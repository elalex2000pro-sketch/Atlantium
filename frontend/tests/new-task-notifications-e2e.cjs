// Ejecutar con la API aislada y Next locales en marcha.
const assert = require("node:assert/strict");
const { launchBrowser } = require('./browser-options.cjs');

async function main() {
  const api = "http://127.0.0.1:8000";
  const web = "http://localhost:3000";
  assert.equal((await (await fetch(api + "/health")).json()).environment, "isolated-chat-test");
  let token;
  async function request(route, data) {
    const response = await fetch(api + "/api/v1" + route, {
      method: data ? "POST" : "GET",
      headers: { "Content-Type": "application/json", ...(token && { Authorization: "Bearer " + token }) },
      body: JSON.stringify(data),
    });
    assert.ok(response.ok, route + " " + response.status);
    return response.json();
  }
  token = (await request("/auth/register", {
    email: `tasks-${Date.now()}@example.com`, password: "TaskTest1234", full_name: "Prueba de tareas",
  })).access_token;
  const user = await request("/auth/me");
  await request("/tasks", { title: "Anterior" });
  const browser = await launchBrowser({ defaultChannel: 'chromium' });
  try {
    const page = await browser.newPage({ serviceWorkers: "block" });
    const alerts = [];
    await page.exposeFunction("captureAlert", payload => {
      alerts.push(payload);
      return { ok: true };
    });
    await page.addInitScript(({ token, user }) => {
      localStorage.setItem("autopilot_token", token);
      localStorage.setItem("autopilot_user", JSON.stringify(user));
      localStorage.setItem("hasCompletedOnboarding_v1", "true");
      window.autopilotDesktop = { notify: payload => window.captureAlert(payload) };
      Object.defineProperty(document, "visibilityState", { get: () => "hidden" });
    }, { token, user });
    await page.goto(web + "/");
    await page.waitForFunction(id => localStorage.getItem("atlantium:new-tasks:v1:" + id), user.id);
    assert.equal(alerts.length, 0);
    const task = await request("/tasks", { title: "Prueba ATL-006" });
    await page.waitForFunction(({ user, task }) =>
      localStorage.getItem("atlantium:new-tasks:v1:" + user.id)?.includes(task.id), { user, task });
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].url, "/planner?task=" + task.id);
    await page.goto(web + alerts[0].url);
    await page.getByText("Editar tarea", { exact: true }).waitFor();
    await page.locator('input[value="Prueba ATL-006"]').waitFor();
    assert.equal(alerts.length, 1);
    console.log("PASS tarea nueva por WebSocket, aviso único y apertura del formulario");
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
