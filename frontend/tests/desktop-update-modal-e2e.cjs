/* Flujo E2E completo de la ventana integrada de actualización de escritorio (ATL-099):
 * detección automática con novedades reales, aplazamiento, autorización explícita de
 * descarga, progreso real, corte de red + reintento, bloqueo ante cambios sin guardar
 * en Cuadernos y LibreOffice, y conservación de sesión, preferencias y PDF local.
 */
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const net = require("node:net");
const { randomUUID } = require("node:crypto");

const API = process.env.SMOKE_API || "http://127.0.0.1:8000";
const WEB = process.env.SMOKE_WEB || "http://localhost:3000";
const FRONTEND = path.resolve(__dirname, "..");
const ROOT = path.resolve(FRONTEND, "..");
const servers = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(check, label, timeout = 120000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(200);
  }
  throw new Error("Timeout: " + label);
}

async function freePort(url) {
  const port = Number(new URL(url).port || 80);
  await new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", () => reject(new Error(`Port ${port} occupied`)));
    probe.listen(port, () => probe.close(resolve));
  });
}

function start(command, args, cwd, env) {
  const child = spawn(command, args, {
    cwd,
    env: { ...process.env, ...env },
    windowsHide: true,
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const entry = { child, log: "" };
  servers.push(entry);
  const collect = (d) => {
    entry.log = (entry.log + d).slice(-12000);
  };
  child.stdout.on("data", collect);
  child.stderr.on("data", collect);
  return entry;
}

function stopServers() {
  for (const { child } of servers) {
    if (child.exitCode !== null) continue;
    try {
      if (process.platform !== "win32" && child.pid) {
        process.kill(-child.pid, "SIGTERM");
      } else {
        child.kill("SIGTERM");
      }
    } catch {
      // Ignorar procesos ya terminados.
    }
  }
}

async function request(route, token, method = "GET", data) {
  const res = await fetch(API + "/api/v1" + route, {
    method,
    headers: {
      ...(token ? { Authorization: "Bearer " + token } : {}),
      "Content-Type": "application/json",
    },
    ...(data ? { body: JSON.stringify(data) } : {}),
  });
  assert.ok(res.ok, `${route}: ${res.status} ${res.ok ? "" : await res.text()}`);
  return res.status === 204 ? null : res.json();
}

async function main() {
  const output = await fs.mkdtemp(path.join(os.tmpdir(), "atlantium-updater-e2e-"));
  try {
    await freePort(API);
    await freePort(WEB);

    const python =
      process.env.SMOKE_PYTHON ||
      (process.platform === "win32"
        ? path.join(ROOT, ".venv311", "Scripts", "python.exe")
        : "python3");

    const apiServer = start(
      python,
      [
        "-m",
        "uvicorn",
        "chat_test_server:app",
        "--app-dir",
        "tests",
        "--host",
        "127.0.0.1",
        "--port",
        new URL(API).port,
      ],
      path.join(ROOT, "backend"),
      { AUTOPILOT_TEST_DIR: path.join(output, "database"), DEBUG: "false" },
    );

    await until(async () => {
      if (apiServer.child.exitCode !== null) throw new Error(apiServer.log);
      try {
        return (await fetch(API + "/health")).ok;
      } catch {
        return false;
      }
    }, "API startup");

    const mode = process.env.SMOKE_WEB_MODE === "start" ? "start" : "dev";
    const webServer = start(
      process.execPath,
      [require.resolve("next/dist/bin/next"), mode, "-p", new URL(WEB).port],
      FRONTEND,
      { NEXT_PUBLIC_API_URL: API, NEXT_TELEMETRY_DISABLED: "1" },
    );

    await until(
      async () => {
        if (webServer.child.exitCode !== null) throw new Error(webServer.log);
        try {
          return (await fetch(WEB + "/login")).ok;
        } catch {
          return false;
        }
      },
      "web startup",
      180000,
    );

    assert.equal(
      (await (await fetch(API + "/health")).json()).environment,
      "isolated-chat-test",
    );

    const reg = await request("/auth/register", null, "POST", {
      email: `updater-${randomUUID()}@example.com`,
      password: "UpdaterUser123!",
      full_name: "Estudiante Actualizador",
    });
    const token = reg.access_token;
    const user = await request("/auth/me", token);
    const notebook = await request("/notebooks", token, "POST", {
      title: "Apuntes de Sistemas",
      color: "#0ea5e9",
      content: "Contenido inicial sincronizado",
    });

    const channel = process.env.SMOKE_BROWSER_CHANNEL || "chromium";
    const browser = await chromium.launch({
      headless: true,
      ...(channel === "chromium" ? {} : { channel }),
    });

    try {
      const context = await browser.newContext({
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0.0.0 Safari/537.36 AcademicAutopilotDesktop/1.8.0",
        serviceWorkers: "block",
      });
      const page = await context.newPage();

      await page.addInitScript(
        ({ token, user }) => {
          localStorage.setItem("autopilot_token", token);
          localStorage.setItem("autopilot_user", JSON.stringify(user));
          localStorage.setItem("hasCompletedOnboarding_v1", "true");
          localStorage.setItem(
            "academic-autopilot-preferences",
            JSON.stringify({ animationLevel: "reduced", density: "comfortable" }),
          );

          const listeners = new Set();
          window.__updaterTest = {
            downloadCalls: 0,
            checkCalls: 0,
            installCalls: 0,
            failNextDownload: true,
            libreOfficeBlocked: true,
            state: {
              status: "available",
              version: "1.9.0",
              progress: 0,
              transferred: 0,
              total: 112800000,
              bytesPerSecond: 0,
              releaseNotes:
                "- Actualización con un clic y confirmación explícita.\n- Bloqueo inteligente ante documentos con cambios sin guardar.",
              releaseDate: "2026-12-20T10:00:00Z",
              releaseUrl:
                "https://github.com/elalex2000pro-sketch/Atlantium-Releases/releases/tag/v1.9.0",
              error: null,
              errorStage: null,
              platform: "win32",
            },
            emit(patch) {
              this.state = { ...this.state, ...patch };
              for (const fn of listeners) fn({ ...this.state });
            },
          };

          window.autopilotDesktop = {
            minimize() {},
            toggleMaximize() {},
            close() {},
            updater: {
              getState: async () => ({ ...window.__updaterTest.state }),
              check: async () => {
                window.__updaterTest.checkCalls += 1;
                return { ...window.__updaterTest.state };
              },
              download: async () => {
                window.__updaterTest.downloadCalls += 1;
                window.__updaterTest.emit({
                  status: "downloading",
                  progress: 42,
                  transferred: 47376000,
                  total: 112800000,
                  bytesPerSecond: 7864320,
                  error: null,
                  errorStage: null,
                });
                if (window.__updaterTest.failNextDownload) {
                  window.__updaterTest.failNextDownload = false;
                  setTimeout(() => {
                    window.__updaterTest.emit({
                      status: "error",
                      errorStage: "download",
                      bytesPerSecond: 0,
                      error:
                        "Se interrumpió la conexión durante la descarga. Comprueba tu red y pulsa «Reintentar».",
                    });
                  }, 120);
                } else {
                  setTimeout(() => {
                    window.__updaterTest.emit({
                      status: "ready",
                      progress: 100,
                      transferred: 112800000,
                      total: 112800000,
                      bytesPerSecond: 0,
                      error: null,
                      errorStage: null,
                    });
                  }, 120);
                }
                return { ...window.__updaterTest.state };
              },
              install: async () => {
                window.__updaterTest.installCalls += 1;
                if (window.__updaterTest.libreOfficeBlocked) {
                  return {
                    ok: false,
                    reason: "libreoffice-open",
                    message:
                      "LibreOffice está en ejecución («practica.odt»). Guarda todos tus cambios en LibreOffice y ciérralo por completo antes de actualizar Atlantium.",
                  };
                }
                return { ok: true };
              },
              onState: (cb) => {
                listeners.add(cb);
                return () => listeners.delete(cb);
              },
            },
          };
        },
        { token, user },
      );

      await page.goto(WEB + "/notebooks", { waitUntil: "domcontentloaded" });

      // Sembrar dato local en IndexedDB para verificar conservación de datos locales.
      await page.evaluate(async (ownerId) => {
        await new Promise((resolve, reject) => {
          const req = indexedDB.open(`atlantium-local-continuity-${ownerId}`, 1);
          req.onupgradeneeded = () => req.result.createObjectStore("books");
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction("books", "readwrite");
            tx.objectStore("books").put(
              { id: "pdf-1", title: "Álgebra Lineal.pdf", page: 14 },
              "pdf-1",
            );
            tx.oncomplete = () => {
              db.close();
              resolve(true);
            };
            tx.onerror = () => reject(tx.error);
          };
          req.onerror = () => reject(req.error);
        });
      }, user.id);

      // 1) Detección automática muestra la ventana con novedades reales, sin iniciar descarga.
      const dialog = page.getByRole("dialog", {
        name: "Nueva versión disponible (v1.9.0)",
      });
      await dialog.waitFor({ timeout: 25000 });
      await dialog
        .getByText("Actualización con un clic y confirmación explícita.")
        .waitFor();
      await dialog
        .getByText("Bloqueo inteligente ante documentos con cambios sin guardar.")
        .waitFor();
      assert.equal(
        await page.evaluate(() => window.__updaterTest.downloadCalls),
        0,
        "No debe descargar sin autorización del usuario",
      );

      // 2) «Más tarde» pospone y cierra; comprobación manual vuelve a abrirla.
      await dialog.getByRole("button", { name: "Más tarde" }).click();
      await dialog.waitFor({ state: "hidden" });
      await page.evaluate(() => {
        window.dispatchEvent(new Event("autopilot:check-for-updates"));
      });
      await dialog.waitFor();

      // 3) «Actualizar ahora» inicia la descarga con progreso real -> falla red -> «Reintentar» -> 100 %.
      await dialog.getByRole("button", { name: "Actualizar ahora" }).click();
      const errorDialog = page.getByRole("dialog", {
        name: "Se interrumpió la descarga",
      });
      await errorDialog.waitFor({ timeout: 10000 });
      await errorDialog
        .getByText(/Se interrumpió la conexión durante la descarga/)
        .waitFor();

      await errorDialog.getByRole("button", { name: "Reintentar" }).click();
      const readyDialog = page.getByRole("dialog", {
        name: "Atlantium v1.9.0 lista para instalar",
      });
      await readyDialog.waitFor({ timeout: 10000 });

      // Ocultar temporalmente el modal listo para editar el cuaderno.
      await readyDialog.getByRole("button", { name: "Más tarde" }).click();
      await readyDialog.waitFor({ state: "hidden" });

      // 4) Editar el cuaderno mientras simulamos caída de guardado remoto: el reinicio DEBE bloquearse.
      let blockNotebookSave = true;
      await page.route(`**/api/v1/notebooks/${notebook.id}`, async (route) => {
        if (route.request().method() === "PATCH" && blockNotebookSave) {
          await route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({ detail: "Servicio temporalmente no disponible" }),
          });
          return;
        }
        await route.continue();
      });

      const editor = page.locator("textarea:not([readonly])").first();
      await editor.waitFor({ timeout: 20000 });
      await editor.fill("Apuntes importantes sin sincronizar todavía");

      await page.evaluate(() => {
        window.dispatchEvent(new Event("autopilot:check-for-updates"));
      });
      await readyDialog.waitFor();
      await readyDialog
        .getByRole("button", { name: "Reiniciar y actualizar" })
        .click();

      const alertBox = readyDialog.getByRole("alert");
      await alertBox.waitFor({ timeout: 10000 });
      assert.match(await alertBox.textContent(), /Cuadernos:/);
      assert.equal(
        await page.evaluate(() => window.__updaterTest.installCalls),
        0,
        "El frontend bloqueó el reinicio antes de llamar a quitAndInstall",
      );

      // 5) Se restablece la API del cuaderno (se sincroniza solo al pulsar Reiniciar), pero LibreOffice sigue abierto -> bloquea.
      blockNotebookSave = false;
      await readyDialog
        .getByRole("button", { name: "Reiniciar y actualizar" })
        .click();
      await until(async () => {
        const text = await alertBox.textContent().catch(() => "");
        return /LibreOffice está en ejecución/.test(text);
      }, "bloqueo por LibreOffice abierto");
      assert.equal(
        await page.evaluate(() => window.__updaterTest.installCalls),
        1,
      );

      // Verificar que el cuaderno YA quedó guardado en el servidor antes del intento de cierre.
      const savedNotebook = await request(`/notebooks/${notebook.id}`, token);
      assert.equal(
        savedNotebook.content,
        "Apuntes importantes sin sincronizar todavía",
      );

      // 6) Cerrar LibreOffice y pulsar «Reiniciar y actualizar» -> éxito y conservación total de datos.
      await page.evaluate(() => {
        window.__updaterTest.libreOfficeBlocked = false;
      });
      await readyDialog
        .getByRole("button", { name: "Reiniciar y actualizar" })
        .click();
      await until(
        async () =>
          (await page.evaluate(() => window.__updaterTest.installCalls)) === 2,
        "instalación autorizada tras guardar todo",
      );

      const preserved = await page.evaluate(async (ownerId) => {
        const book = await new Promise((resolve, reject) => {
          const req = indexedDB.open(`atlantium-local-continuity-${ownerId}`, 1);
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction("books", "readonly");
            const getReq = tx.objectStore("books").get("pdf-1");
            getReq.onsuccess = () => {
              db.close();
              resolve(getReq.result);
            };
            getReq.onerror = () => reject(getReq.error);
          };
          req.onerror = () => reject(req.error);
        });
        return {
          token: localStorage.getItem("autopilot_token"),
          prefs: JSON.parse(
            localStorage.getItem("academic-autopilot-preferences") || "{}",
          ),
          book,
        };
      }, user.id);

      assert.equal(preserved.token, token);
      assert.equal(preserved.prefs.animationLevel, "reduced");
      assert.deepEqual(preserved.book, {
        id: "pdf-1",
        title: "Álgebra Lineal.pdf",
        page: 14,
      });

      console.log(
        "PASS E2E actualizador escritorio: detección, notas reales, descarga autorizada, corte+reintento, bloqueo Cuadernos/LibreOffice y conservación de datos",
      );
    } finally {
      await browser.close();
    }
  } finally {
    stopServers();
    await fs.rm(output, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
