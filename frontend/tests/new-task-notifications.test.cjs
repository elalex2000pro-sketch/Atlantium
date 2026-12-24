const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function fixture() {
  const values = new Map();
  const alerts = [];
  const window = {
    localStorage: {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
      removeItem: key => values.delete(key),
    },
    autopilotDesktop: { notify: payload => { alerts.push(payload); return { ok: true }; } },
  };
  function load(name) {
    const source = fs.readFileSync(path.join(__dirname, "../src/lib", name + ".ts"), "utf8");
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    const exports = {};
    vm.runInNewContext(outputText, { exports, require: load, window, navigator: {} });
    return exports;
  }
  const api = load("new-task-notifications");
  const check = (tasks, user = "a") => api.notifyNewTasks(user, tasks, () => false);
  return { ...api, check, alerts, values, window, load };
}

const task = (id, fields) => ({
  id, title: id, user_id: "a", status: "pending", created_at: new Date().toISOString(), ...fields,
});

test("primera lectura silenciosa, recarga, dos lectores, desaparición y cambio de día", async () => {
  const { check, alerts, load, values } = fixture();
  await check([task("previa")]);
  assert.equal(alerts.length, 0);
  const items = [task("previa"), task("a/b", { source: "moodle" })];
  await Promise.all([check(items), check(items)]);
  await check([]);
  values.delete("autopilot_notified_v1");
  await load("new-task-notifications").notifyNewTasks("a", items, () => false);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].url, "/planner?task=a%2Fb");
});

test("agrupa importaciones y evita duplicar el aviso diario de entrega", async () => {
  const { check, alerts, load } = fixture();
  await check([]);
  await check(Array.from({ length: 20 }, (_, i) => task(String(i), { source: "google_classroom" })));
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].title, "20 tareas nuevas");
  assert.equal(await load("system-notifications").notifyOnce("deadline:3", {}), false);
});

test("ignora tareas antiguas, inválidas, ajenas, aplazadas, entregadas e inactivas", async () => {
  const { check, alerts } = fixture();
  await check([]);
  await check([
    { created_at: "2020-01-01" }, { created_at: "?" }, { user_id: "b" }, { status: "archived" },
    { status: "completed" }, { snoozed_until: "2099-01-01" }, { parent_task_id: "x" },
    { due_at: "2020-01-01" }, { delivery_status: "declared" },
  ].map((fields, i) => task(String(i), fields)));
  assert.equal(alerts.length, 0);
});

test("preferencia aislada, reactivación silenciosa, permiso denegado y cancelación", async () => {
  const { check, alerts, window, setTaskAlertsEnabled, notifyNewTasks } = fixture();
  await check([]);
  setTaskAlertsEnabled("a", false);
  await check([task("silenciada")]);
  await check([], "b");
  await check([task("otra", { user_id: "b" })], "b");
  setTaskAlertsEnabled("a", true);
  await check([task("silenciada")]);
  await notifyNewTasks("a", [task("cancelada")], () => true);
  assert.equal(alerts.length, 1);
  delete window.autopilotDesktop;
  await check([task("sin permiso")]);
  assert.equal(alerts.length, 1);
});

test("un fallo de entrega permite reintentar sin repetir la carga inicial", async () => {
  const { check, alerts, window } = fixture();
  await check([]);
  const notify = window.autopilotDesktop.notify;
  window.autopilotDesktop.notify = () => ({ ok: false });
  await check([task("fallo")]);
  window.autopilotDesktop.notify = notify;
  await check([task("fallo")]);
  assert.equal(alerts.length, 1);
});

test("migra estado heredado desde miiboo:new-tasks:v1: sin reactivar ni duplicar avisos", async () => {
  const { check, alerts, values, taskAlertsEnabled, setTaskAlertsEnabled } = fixture();
  values.set("miiboo:new-tasks:v1:a", "off");
  assert.equal(taskAlertsEnabled("a"), false);
  await check([task("ignorada")]);
  assert.equal(alerts.length, 0);

  setTaskAlertsEnabled("a", true);
  assert.equal(values.has("miiboo:new-tasks:v1:a"), false);
  assert.equal(values.get("atlantium:new-tasks:v1:a"), "");

  const seen = { since: Date.now() - 10_000, seen: { previa: Date.now() } };
  values.delete("atlantium:new-tasks:v1:a");
  values.set("miiboo:new-tasks:v1:a", JSON.stringify(seen));
  await check([task("previa")]);
  assert.equal(alerts.length, 0);
  assert.equal(values.has("miiboo:new-tasks:v1:a"), false);
  assert.ok(values.get("atlantium:new-tasks:v1:a")?.includes("previa"));
});

