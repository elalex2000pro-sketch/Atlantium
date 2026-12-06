"use strict";

const fs = require("node:fs/promises");
const { constants, createReadStream } = require("node:fs");
const { createHash, randomUUID } = require("node:crypto");
const { basename, dirname, extname, isAbsolute, join } = require("node:path");

const formats = {
  odt: ["writer", "writer8"], docx: ["writer", "Office Open XML Text"],
  ods: ["calc", "calc8"], xlsx: ["calc", "Calc MS Excel 2007 XML"],
  odp: ["impress", "impress8"], pptx: ["impress", "Impress MS PowerPoint 2007 XML"],
  odg: ["draw", "draw8"], odb: ["base", "StarOffice XML (Base)"], odf: ["math", "math8"],
};
const odf = { writer: "odt", calc: "ods", impress: "odp", draw: "odg", base: "odb", math: "odf" };
const extension = file => extname(file).slice(1).toLowerCase();
const draftId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const conflict = () => new Error("El archivo cambió fuera de Atlantium. Usa Guardar como para conservar ambas versiones.");
const samePath = (a, b) => process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;

async function localPath(file) {
  if (!isAbsolute(file) || (process.platform === "win32" && !/^[a-z]:[\\/][^:]*$/i.test(file))) {
    throw new Error("Selecciona un archivo local.");
  }
  const parent = await fs.realpath(dirname(file));
  if (!samePath(parent, dirname(file))) throw new Error("Selecciona una carpeta sin redirecciones.");
  const name = basename(file);
  if (process.platform === "win32" && (/[. ]$/.test(name) ||
      /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(name))) {
    throw new Error("Nombre de archivo no válido.");
  }
  return join(parent, name);
}

async function revision(file) {
  let before;
  try { before = await fs.lstat(file, { bigint: true }); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
  if (!before.isFile() || !samePath(await fs.realpath(file), file)) {
    throw new Error("Selecciona un archivo normal, sin enlaces ni redirecciones.");
  }
  const stamp = stat => [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(":");
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  if (stamp(await fs.lstat(file, { bigint: true })) !== stamp(before)) throw conflict();
  return { stamp: stamp(before), hash: hash.digest("hex") };
}

const unchanged = (a, b) => a?.stamp === b?.stamp && a?.hash === b?.hash;

async function importCopy(file, folder) {
  const source = await localPath(file);
  const ext = extension(source);
  if (!Object.hasOwn(formats, ext)) throw new Error("Formato de documento incompatible.");
  const baseline = await revision(source);
  if (!baseline) throw conflict();
  const copy = join(folder, "input." + ext);
  await fs.copyFile(source, copy, constants.COPYFILE_EXCL);
  if ((await revision(copy)).hash !== baseline.hash || !unchanged(baseline, await revision(source))) throw conflict();
  return { source, baseline, ext, module: formats[ext][0] };
}

async function publish(staged, destination, baseline) {
  const target = await localPath(destination);
  const sibling = join(dirname(target), ".atlantium-" + randomUUID() + ".tmp");
  await fs.copyFile(staged, sibling, constants.COPYFILE_EXCL);
  try {
    const handle = await fs.open(sibling, "r+");
    try { await handle.sync(); } finally { await handle.close(); }
    if (!unchanged(await revision(target), baseline)) throw conflict();
    if (baseline) await fs.rename(sibling, target);
    else {
      try { await fs.link(sibling, target); }
      catch (error) { if (error.code === "EEXIST") throw conflict(); throw error; }
    }
  } finally {
    await fs.rm(sibling, { force: true }).catch(() => {});
  }
}

function alive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code !== "ESRCH"; }
}

function recovery(root) {
  async function load(id) {
    if (!root || !draftId.test(id)) return null;
    const folder = join(root, id);
    try {
      if (!samePath(await fs.realpath(folder), folder)) return null;
      const meta = JSON.parse(await fs.readFile(join(folder, "document.json"), "utf8"));
      if (!Object.hasOwn(odf, meta.module) || !Object.hasOwn(formats, meta.ext) ||
          formats[meta.ext][0] !== meta.module || !Number.isSafeInteger(meta.pid) ||
          (meta.source !== undefined && (typeof meta.source !== "string" || !isAbsolute(meta.source))) ||
          meta.pid < 0 || (meta.pid > 0 && alive(meta.pid)) ||
          !(await fs.lstat(join(folder, "draft." + odf[meta.module]))).isFile()) return null;
      return { folder, meta };
    } catch { return null; }
  }

  return {
    load,
    async list() {
      if (!root) return [];
      const entries = await fs.readdir(root).catch(() => []);
      const result = await Promise.all(entries.map(async id => {
        const draft = await load(id);
        return draft && { id, name: draft.meta.source ? basename(draft.meta.source) : "Sin título", module: draft.meta.module };
      }));
      return result.filter(Boolean);
    },
    async create(draft) {
      await fs.mkdir(root, { recursive: true });
      if (!samePath(await fs.realpath(root), root)) {
        throw new Error("La carpeta de recuperación está redirigida.");
      }
      const folder = join(root, randomUUID());
      if (draft) await fs.rename(draft.folder, folder);
      else await fs.mkdir(folder);
      return folder;
    },
    async record(folder, meta, pid = process.pid) {
      const path = join(folder, "document.json");
      await fs.writeFile(path + ".tmp", JSON.stringify({ ...meta, pid }));
      await fs.rename(path + ".tmp", path);
    },
  };
}

module.exports = { formats, odf, extension, draftId, localPath, revision, unchanged, importCopy, publish, recovery };
