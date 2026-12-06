"use strict";

const { execFile, spawn } = require("node:child_process");
const { promisify } = require("node:util");
const { createHash } = require("node:crypto");
const { createReadStream, createWriteStream } = require("node:fs");
const { mkdtemp, rm } = require("node:fs/promises");
const { basename, join } = require("node:path");
const { tmpdir, release, machine } = require("node:os");
const { Readable, Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");

const VERSION = "26.8.3";
const FILE = "LibreOffice_26.8.3_Win_x86-64.msi";
const URL_MSI = "https://download.documentfoundation.org/libreoffice/stable/26.8.3/win/x86_64/" + FILE;
const SHA256 = "0e6918c273eabbdbbd800ee0dacbbf130a14c13c2e4cec861b06dd59e015bf94";
const MAX_BYTES = 750 * 1024 * 1024;
const run = promisify(execFile);
const system = (...path) => join(process.env.SystemRoot, "System32", ...path);
const powershell = systemRoot => join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");

function platformSupported() {
  const [major, , build] = release().split(".").map(Number);
  return process.platform === "win32" && process.arch === "x64" && machine() === "x86_64" &&
    (major > 10 || (major === 10 && build >= 19041));
}

async function checkProcessor() {
  try {
    await run(powershell(process.env.SystemRoot), ["-NoProfile", "-NonInteractive", "-Command", `
      $ErrorActionPreference = 'Stop'
      Add-Type -Namespace Atlantium -Name Processor -MemberDefinition '
        [System.Runtime.InteropServices.DllImport("kernel32.dll")]
        public static extern bool IsProcessorFeaturePresent(uint feature);'
      foreach ($feature in 13, 14, 36, 37, 38) {
        if (![Atlantium.Processor]::IsProcessorFeaturePresent($feature)) { exit 1 }
      }
    `], { timeout: 10000, windowsHide: true });
  } catch {
    throw new Error("Windows no pudo confirmar las instrucciones de CPU que requiere LibreOffice.");
  }
}

async function registeredVersion() {
  const { stdout } = await run(powershell(process.env.SystemRoot), [
    "-NoProfile", "-NonInteractive", "-Command", `
      $ErrorActionPreference = 'Stop'
      $registered = $false
      foreach ($hive in 'LocalMachine', 'CurrentUser') {
        foreach ($view in 'Registry64', 'Registry32') {
          $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey($hive, $view)
          $uno = $base.OpenSubKey('SOFTWARE\\LibreOffice\\UNO\\InstallPath')
          if ($uno) { $registered = $true }
          $products = $base.OpenSubKey('SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall')
          if (!$products) { continue }
          foreach ($name in $products.GetSubKeyNames()) {
            $item = $products.OpenSubKey($name)
            if ($item -and $item.GetValue('DisplayName') -match '^LibreOffice(?:\\s|$)' -and
                $item.GetValue('DisplayName') -notmatch 'Help Pack|Language Pack') {
              $version = $item.GetValue('DisplayVersion')
              if ($version -match '^\\d+(?:\\.\\d+){1,3}$') { $version } else { 'unknown' }
              exit
            }
          }
        }
      }
      if ($registered) { 'unknown' }
    `,
  ], { timeout: 10000, windowsHide: true });
  return stdout.trim() || null;
}

async function download(file, signal, progress, request = fetch) {
  let url = new URL(URL_MSI);
  for (let redirects = 0; redirects < 5; redirects += 1) {
    const response = await request(url, { signal, redirect: "manual" });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      const location = response.headers.get("location");
      if (!location) break;
      url = new URL(location, url);
      if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443") ||
          basename(url.pathname) !== FILE) break;
      continue;
    }
    const length = Number(response.headers.get("content-length")) || undefined;
    if (response.status !== 200 || !response.body || (length && length > MAX_BYTES)) {
      await response.body?.cancel();
      break;
    }
    let received = 0;
    const counter = new Transform({
      transform(chunk, _encoding, done) {
        received += chunk.length;
        if (received > MAX_BYTES) return done(new Error("La descarga supera el tamaño permitido."));
        progress(received, length);
        done(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(response.body), counter, createWriteStream(file, { flags: "wx" }), { signal });
    if (!received || (length && received !== length)) throw new Error("La descarga quedó incompleta.");
    return;
  }
  throw new Error("No se pudo descargar el MSI desde un servidor HTTPS de la distribución oficial.");
}

async function checkHash(file, expected = SHA256) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  if (hash.digest("hex") !== expected) throw new Error("La suma SHA-256 del instalador no coincide.");
}

async function checkSignature(file, execute = run) {
  try {
    await execute(powershell(process.env.SystemRoot), ["-NoProfile", "-NonInteractive", "-Command", `
      $ErrorActionPreference = 'Stop'
      $sig = Get-AuthenticodeSignature -LiteralPath $env:ATLANTIUM_LO_MSI
      if ($sig.Status -ne 'Valid' -or
          $sig.SignerCertificate.GetNameInfo('SimpleName', $false) -ne 'The Document Foundation') { exit 1 }
    `], { env: { ...process.env, ATLANTIUM_LO_MSI: file }, timeout: 30000, windowsHide: true });
  } catch {
    throw new Error("Windows no pudo verificar la firma de The Document Foundation.");
  }
}

function launchMsi(file) {
  return new Promise((resolve, reject) => {
    const child = spawn(system("msiexec.exe"), ["/i", file, "/norestart"], { stdio: "ignore" });
    child.once("error", reject);
    child.once("close", resolve);
  });
}

function createInstaller({
  scan, confirm, supported = platformSupported(), fetchMsi = download,
  verifyPlatform = checkProcessor, verifyHash = checkHash, verifySignature = checkSignature, launch = launchMsi,
}) {
  let current = null;
  let state = { phase: "idle" };
  return {
    supported,
    state: () => ({ ...state }),
    cancel() {
      if (state.phase !== "installing") current?.abort();
    },
    async start(stillAuthorized) {
      if (!supported || current) return;
      const controller = new AbortController();
      current = controller;
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10 * 60 * 1000)]);
      let folder;
      const guard = () => {
        signal.throwIfAborted();
        if (!stillAuthorized()) throw new DOMException("La ventana ya no está en Ajustes.", "AbortError");
      };
      try {
        state = { phase: "checking" };
        if (await scan() !== "missing") return;
        await verifyPlatform();
        guard();
        folder = await mkdtemp(join(tmpdir(), "atlantium-lo-installer-"));
        const file = join(folder, FILE);
        state = { phase: "downloading", received: 0 };
        await fetchMsi(file, signal, (received, total) => { state = { phase: "downloading", received, total }; });
        guard();
        state = { phase: "verifying" };
        await verifyHash(file);
        await verifySignature(file);
        guard();
        state = { phase: "confirming" };
        if (!await confirm(VERSION)) { state = { phase: "canceled" }; return; }
        guard();
        guard();
        if (await scan() !== "missing") return;
        await verifyHash(file);
        guard();
        state = { phase: "installing" };
        const code = await launch(file);
        state = { phase: "checking" };
        const detection = await scan();
        if (code === 1602) { state = { phase: "canceled" }; return; }
        if (![0, 1641, 3010].includes(code)) throw new Error("Windows Installer terminó con un error (" + (code ?? "desconocido") + ").");
        if (detection !== "available") {
          if (code === 1641 || code === 3010) throw new Error("Reinicia Windows y vuelve a comprobar LibreOffice.");
          throw new Error("Terminó el instalador, pero Atlantium aún no detecta una instalación compatible.");
        }
        state = { phase: "done" };
      } catch (error) {
        state = controller.signal.aborted || error.name === "AbortError" ? { phase: "canceled" } :
          { phase: "error", error: error.name === "TimeoutError" ? "La descarga superó el tiempo de espera." :
            error.code || error instanceof TypeError ? "No se pudo completar la descarga o iniciar el instalador." : error.message };
      } finally {
        if (folder) await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
        if (!["done", "canceled", "error"].includes(state.phase)) state = { phase: "idle" };
        current = null;
      }
    },
  };
}

module.exports = { createInstaller, registeredVersion, download, checkHash, checkSignature, checkProcessor };
