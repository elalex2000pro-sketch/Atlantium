"use strict";

const { execSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const desktopDir = path.resolve(__dirname, "..");
const repoRoot = path.resolve(desktopDir, "..");
const frontendDir = path.join(repoRoot, "frontend");
const outDir = path.join(frontendDir, "out");
const targetDir = path.join(desktopDir, "app-web");

console.log("[prepare-web] Compilando frontend en modo exportación estática de escritorio…");
execSync("npm run build", {
  cwd: frontendDir,
  stdio: "inherit",
  env: {
    ...process.env,
    ATLANTIUM_DESKTOP_EXPORT: "1",
  },
});

if (!fs.existsSync(path.join(outDir, "index.html"))) {
  throw new Error(`No se encontró ${path.join(outDir, "index.html")} tras la compilación estática.`);
}

fs.rmSync(targetDir, { recursive: true, force: true });
fs.cpSync(outDir, targetDir, { recursive: true });
console.log(`[prepare-web] Bundle local copiado a ${targetDir}`);
