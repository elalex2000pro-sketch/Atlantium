// Ejecutar con la API SQLite aislada de smoke y Next local en los puertos 8000/3000.
const assert = require("node:assert/strict");
const { launchBrowser } = require('./browser-options.cjs');

async function main() {
  const api = "http://127.0.0.1:8000";
  assert.equal((await (await fetch(api + "/health")).json()).environment, "isolated-chat-test");
  async function request(path, token, body) {
    const response = await fetch(api + "/api/v1" + path, {
      method: body ? "POST" : "GET",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    assert.ok(response.ok, path + " " + response.status);
    return response.status === 204 ? null : response.json();
  }
  async function account(name) {
    const { access_token: token } = await request("/auth/register", "", {
      email: name + Date.now() + "@example.com", password: "AulasTest123", full_name: name,
    });
    return { token, user: await request("/auth/me", token) };
  }
  const author = await account("Autor");
  const reader = await account("Lector");
  const group = await request("/classes", author.token, { name: "Biblioteca compartida" });
  await request("/classes/join", reader.token, { code: group.code });
  const browser = await launchBrowser({ executablePath: process.env.CHROMIUM_PATH, defaultChannel: 'chromium' });
  try {
    async function resources(account) {
      const context = await browser.newContext({ serviceWorkers: "block" });
      const page = await context.newPage();
      await page.addInitScript(({token, user}) => {
        localStorage.setItem("autopilot_token", token);
        localStorage.setItem("autopilot_user", JSON.stringify(user));
        localStorage.setItem("hasCompletedOnboarding_v1", "true");
      }, account);
      await page.goto("http://localhost:3000/classes/" + group.id);
      await page.getByRole("tab", { name: "Materiales", exact: true }).click();
      return page;
    }
    const source = await browser.newPage();
    await source.setContent('<p style="break-after:page">Uno</p><p>Dos</p>');
    const buffer = await source.pdf();
    const publisher = await resources(author);
    await publisher.locator('input[type=file][accept*=".epub"]').setInputFiles({
      name: "Tema.PDF", mimeType: "application/pdf", buffer,
    });
    await publisher.getByLabel("Abrir Tema.PDF").waitFor();
    const page = await resources(reader);
    let downloads = 0;
    page.on("download", () => downloads++);
    const open = page.getByLabel("Abrir Tema.PDF");
    await open.click();
    const modal = page.getByRole("dialog", { name: "Tema.PDF" });
    await modal.locator("canvas").waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await modal.getByLabel("Página siguiente").click();
    await modal.getByText("2 / 2").waitFor();
    await modal.locator("canvas").waitFor();
    await page.keyboard.press("Escape");
    await modal.waitFor({state: "detached"});
    await page.route("**/files/*/download", route => route.fulfill({ status: 206, body: "partial" }), { times: 1 });
    await open.click();
    await modal.getByText("El PDF está incompleto.").waitFor();
    await modal.getByLabel("Cerrar PDF").click();
    // Una fila aún visible en la caché no basta para autorizar la lectura.
    await page.route(/\/files\?class_id=/, route => route.fulfill({ json: [] }));
    await open.click();
    await modal.getByText("Este archivo ya no está disponible en el aula.").waitFor();
    await page.unroute(/\/files\?class_id=/);
    await modal.getByLabel("Cerrar PDF").click();
    await open.click();
    await modal.locator("canvas").waitFor();
    const otherTab = await page.context().newPage();
    await otherTab.goto("http://localhost:3000/login");
    await otherTab.evaluate(token => localStorage.setItem("autopilot_token", token), author.token);
    await modal.locator("canvas").waitFor({ state: "detached" });
    assert.equal(downloads, 0);
    const [file] = await request("/files?class_id=" + group.id, reader.token);
    await request("/classes/" + group.id + "/leave", reader.token, {});
    const denied = await fetch(api + "/api/v1/files/" + file.id + "/download", {
      headers: { Authorization: "Bearer " + reader.token },
    });
    assert.equal(denied.status, 404);
    const url = api + "/api/v1/files/" + file.id;
    const headers = { Authorization: "Bearer " + author.token };
    assert.equal((await fetch(url, { method: "DELETE", headers })).status, 204);
    assert.equal((await fetch(url + "/download", { headers })).status, 404);
    console.log("PASS lectura, navegación, cierre, PDF parcial, sesión, permisos y borrado");
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
