"use strict";

const dgram = require("node:dgram");
const http = require("node:http");
const https = require("node:https");
const os = require("node:os");

const {
  DEFAULT_PORT,
  MULTICAST_GROUP,
  buildAnnouncement,
  validatePeerInfo,
} = require("./protocol.cjs");

const PEER_TTL_MS = 45000;
const ANNOUNCE_INTERVAL_MS = 15000;

function getLocalIPv4Interfaces() {
  const interfaces = os.networkInterfaces();
  const result = [];
  for (const [name, addrs] of Object.entries(interfaces)) {
    if (!Array.isArray(addrs)) continue;
    for (const addr of addrs) {
      if (addr.family === "IPv4" && !addr.internal && addr.address) {
        result.push({ name, address: addr.address, netmask: addr.netmask });
      }
    }
  }
  return result;
}

function probeHttpPeer(ip, port, protocol, timeoutMs = 450) {
  return new Promise((resolve) => {
    const mod = protocol === "http" ? http : https;
    const req = mod.request(
      {
        hostname: ip,
        port,
        path: "/api/localsend/v2/info",
        method: "GET",
        timeout: timeoutMs,
        ...(protocol === "https" ? { rejectUnauthorized: false } : {}),
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          resolve(null);
          return;
        }
        const chunks = [];
        let total = 0;
        res.on("data", (chunk) => {
          total += chunk.length;
          if (total <= 16384) chunks.push(chunk);
        });
        res.on("end", () => {
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            const valid = validatePeerInfo(parsed);
            resolve(valid ? { ...valid, ip } : null);
          } catch {
            resolve(null);
          }
        });
      },
    );
    req.on("timeout", () => {
      req.destroy();
      resolve(null);
    });
    req.on("error", () => resolve(null));
    req.end();
  });
}

function createDiscovery({ getLocalInfo, onPeersChanged }) {
  let socket = null;
  let announceTimer = null;
  let pruneTimer = null;
  let running = false;
  const peers = new Map(); // fingerprint -> peer

  function emitPeers() {
    if (typeof onPeersChanged === "function") {
      onPeersChanged(listPeers());
    }
  }

  function listPeers() {
    const now = Date.now();
    return Array.from(peers.values())
      .filter((p) => now - p.lastSeen < PEER_TTL_MS)
      .sort((a, b) => a.alias.localeCompare(b.alias, "es"));
  }

  function upsertPeer(rawInfo, ip) {
    const valid = validatePeerInfo(rawInfo);
    if (!valid || !ip) return null;
    const local = getLocalInfo();
    if (valid.fingerprint === local.fingerprint) return null;
    const cleanIp = String(ip).replace(/^::ffff:/, "");
    const existing = peers.get(valid.fingerprint);
    const next = {
      ...valid,
      ip: cleanIp,
      lastSeen: Date.now(),
    };
    peers.set(valid.fingerprint, next);
    if (
      !existing ||
      existing.alias !== next.alias ||
      existing.ip !== next.ip ||
      existing.port !== next.port
    ) {
      emitPeers();
    }
    return next;
  }

  function removePeer(fingerprint) {
    if (peers.delete(fingerprint)) {
      emitPeers();
    }
  }

  function announceNow(announce = true) {
    if (!socket || !running) return;
    const local = getLocalInfo();
    const payload = Buffer.from(JSON.stringify(buildAnnouncement(local, announce)), "utf8");
    const ifaces = getLocalIPv4Interfaces();
    if (ifaces.length === 0) {
      try {
        socket.send(payload, 0, payload.length, DEFAULT_PORT, MULTICAST_GROUP);
      } catch {
        // Ignorar errores de red transitorios.
      }
      return;
    }
    for (const iface of ifaces) {
      try {
        socket.setMulticastInterface(iface.address);
        socket.send(payload, 0, payload.length, DEFAULT_PORT, MULTICAST_GROUP);
      } catch {
        // Algunas interfaces virtuales no soportan multicast.
      }
    }
  }

  async function scanSubnet() {
    const local = getLocalInfo();
    const ifaces = getLocalIPv4Interfaces();
    const candidates = [];
    for (const iface of ifaces) {
      const parts = iface.address.split(".");
      if (parts.length !== 4) continue;
      const prefix = `${parts[0]}.${parts[1]}.${parts[2]}`;
      const selfLast = Number(parts[3]);
      for (let i = 1; i <= 254; i += 1) {
        if (i === selfLast) continue;
        candidates.push(`${prefix}.${i}`);
      }
    }
    const uniqueIps = Array.from(new Set(candidates)).slice(0, 512);
    const batchSize = 32;
    for (let i = 0; i < uniqueIps.length; i += batchSize) {
      if (!running) break;
      const batch = uniqueIps.slice(i, i + batchSize);
      const found = await Promise.all(
        batch.map(async (ip) => {
          const httpsPeer = await probeHttpPeer(ip, DEFAULT_PORT, "https", 300);
          if (httpsPeer) return httpsPeer;
          return probeHttpPeer(ip, DEFAULT_PORT, "http", 250);
        }),
      );
      for (const peer of found) {
        if (peer && peer.fingerprint !== local.fingerprint) {
          upsertPeer(peer, peer.ip);
        }
      }
    }
    return listPeers();
  }

  async function registerPeerByIp(ip, port = DEFAULT_PORT) {
    const cleanIp = String(ip || "").trim();
    if (!cleanIp) return null;
    const peer =
      (await probeHttpPeer(cleanIp, port, "https", 1200)) ||
      (await probeHttpPeer(cleanIp, port, "http", 1200));
    if (!peer) return null;
    return upsertPeer(peer, cleanIp);
  }

  async function start() {
    if (running) return;
    running = true;
    socket = dgram.createSocket({ type: "udp4", reuseAddr: true });

    socket.on("message", (msg, rinfo) => {
      try {
        const parsed = JSON.parse(msg.toString("utf8"));
        if (parsed && parsed.announce === false && typeof parsed.fingerprint === "string") {
          removePeer(parsed.fingerprint);
          return;
        }
        upsertPeer(parsed, rinfo.address);
      } catch {
        // Ignorar paquetes UDP malformados.
      }
    });

    socket.on("error", () => {
      // No derribar Electron si el puerto UDP 53317 está ocupado por otra instancia.
    });

    await new Promise((resolve) => {
      socket.bind(DEFAULT_PORT, () => {
        try {
          socket.setBroadcast(true);
          socket.setMulticastTTL(128);
          for (const iface of getLocalIPv4Interfaces()) {
            try {
              socket.addMembership(MULTICAST_GROUP, iface.address);
            } catch {
              // Ignorar interfaces incompatibles.
            }
          }
        } catch {
          // Continuar con fallback HTTP si multicast falla.
        }
        resolve();
      });
    });

    announceNow(true);
    announceTimer = setInterval(() => announceNow(true), ANNOUNCE_INTERVAL_MS);
    pruneTimer = setInterval(() => {
      const now = Date.now();
      let changed = false;
      for (const [fp, peer] of peers.entries()) {
        if (now - peer.lastSeen >= PEER_TTL_MS) {
          peers.delete(fp);
          changed = true;
        }
      }
      if (changed) emitPeers();
    }, 10000);
  }

  async function stop() {
    if (!running) return;
    announceNow(false);
    running = false;
    if (announceTimer) {
      clearInterval(announceTimer);
      announceTimer = null;
    }
    if (pruneTimer) {
      clearInterval(pruneTimer);
      pruneTimer = null;
    }
    if (socket) {
      try {
        socket.close();
      } catch {
        // Ignorar al cerrar.
      }
      socket = null;
    }
    peers.clear();
    emitPeers();
  }

  return {
    start,
    stop,
    listPeers,
    upsertPeer,
    announceNow,
    scanSubnet,
    registerPeerByIp,
  };
}

module.exports = {
  createDiscovery,
  getLocalIPv4Interfaces,
  probeHttpPeer,
};
