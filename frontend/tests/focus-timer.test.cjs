const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const { test } = require("node:test");

const source = fs.readFileSync(path.join(__dirname, "../src/lib/focus-timer.ts"), "utf8");
const exportsObject = {};
vm.runInNewContext(ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: exportsObject });

const { claimExpired, readTimerState, readyTimer, remainingMs, timerKey, toggleTimer, validTimerMinutes, writeTimerState } = exportsObject;
const readTimer = (storage, userId) => readTimerState(storage, userId).timer;
const newId = () => "test-session";
const start = 100_000;

test("start, pause and resume preserve exact remaining time and session ID", () => {
  const running = toggleTimer(readyTimer(), start, newId);
  assert.equal(running.endsAt, start + 1_500_000);
  assert.equal(remainingMs(running, start + 37_432), 1_462_568);
  const paused = toggleTimer(running, start + 37_432, newId);
  assert.equal(paused.status, "paused");
  assert.equal(remainingMs(paused, start + 900_000), 1_462_568);
  const resumed = toggleTimer(paused, start + 900_000, () => assert.fail("new session"));
  assert.equal(resumed.id, running.id);
  assert.equal(resumed.endsAt, start + 2_362_568);
});

test("completion is claimed only after the deadline and cannot be reclaimed", () => {
  const running = toggleTimer(readyTimer("break"), start, newId);
  assert.equal(running.endsAt, start + 300_000);
  assert.equal(claimExpired(running, running.endsAt - 1), running);
  assert.equal(remainingMs(running, running.endsAt + 86_400_000), 0);
  const claimed = claimExpired(running, running.endsAt);
  assert.equal(claimed.status, "sending");
  assert.equal(claimed.id, running.id);
  assert.equal(claimExpired(claimed, running.endsAt + 1_000), claimed);
});

test("reload restores a running or paused account, and catches up after closing", () => {
  const running = toggleTimer(readyTimer(), start, newId);
  const paused = toggleTimer(running, start + 120_000, newId);
  const storage = new Map([
    [timerKey("alice"), JSON.stringify(running)],
    [timerKey("bob"), JSON.stringify(paused)],
  ]);
  const localStorage = { getItem: key => storage.get(key) ?? null };
  const restored = readTimer(localStorage, "alice");
  assert.equal(remainingMs(restored, start + 600_000), 900_000);
  assert.equal(claimExpired(restored, running.endsAt + 60_000).status, "sending");
  assert.equal(remainingMs(readTimer(localStorage, "bob"), running.endsAt), 1_380_000);
  const other = readTimer(localStorage, "carol");
  assert.equal(other.status, "ready");
  assert.equal(other.id, null);
});

test("invalid snapshots are ignored and unconfirmed saves are never claimed again", () => {
  const invalid = readTimer({ getItem: () => "{bad json" }, "alice");
  assert.equal(invalid.status, "ready");
  const running = toggleTimer(readyTimer(), start, newId);
  const sending = claimExpired(running, running.endsAt);
  const stored = readTimer({getItem: () => JSON.stringify({...sending, status: "unconfirmed"})}, "alice");
  assert.equal(claimExpired(stored, running.endsAt + 1_000), stored);
});

test("custom durations are validated independently and scoped to the account", () => {
  const values = new Map([
    [timerKey("alice"), JSON.stringify({ ...readyTimer("break"), durations: { focus: 120, break: 60 } })],
    [timerKey("bob"), JSON.stringify({ ...readyTimer(), durations: { focus: 120.5, break: 1 } })],
  ]);
  const storage = { getItem: key => values.get(key) ?? null };
  assert.equal(readTimer(storage, "alice").duration, 3600);
  assert.equal(readTimerState(storage, "alice").durations.focus, 120);
  assert.equal(readTimer(storage, "bob").duration, 1500);
  assert.equal(readTimerState(storage, "bob").durations.break, 1);
  assert.equal(readTimerState(storage, "carol").durations.break, 5);
  for (const [mode, max] of [["focus", 120], ["break", 60]]) {
    assert.ok(validTimerMinutes(mode, 1));
    assert.ok(validTimerMinutes(mode, max));
    for (const invalid of [0, -1, max + 1, 1.5, "12", NaN, Infinity]) {
      assert.equal(validTimerMinutes(mode, invalid), false);
    }
  }
});

test("running and paused durations are restored independently of newer preferences", () => {
  const durations = { focus: 120, break: 60 };
  const running = toggleTimer(readyTimer("focus", durations), start, newId);
  const paused = toggleTimer(running, start + 35_000, newId);
  const stored = JSON.stringify({ ...paused, durations: { focus: 1, break: 1 } });
  const restored = readTimerState({ getItem: () => stored }, "alice");
  assert.equal(restored.timer.duration, 7200);
  assert.equal(restored.durations.focus, 1);
  const resumed = toggleTimer(restored.timer, start + 300_000, () => assert.fail("new ID"));
  assert.equal(resumed.id, paused.id);
  assert.equal(resumed.endsAt, start + 300_000 + 7_165_000);
});

test("pending saves survive a new timer while legacy ambiguous saves have no retry receipt", () => {
  const storage = {
    raw: JSON.stringify({ mode: "focus", duration: 1500, status: "unconfirmed", id: newId() }),
    getItem() { return this.raw; },
    setItem(_key, value) { this.raw = value; },
  };
  const legacy = readTimerState(storage, "alice");
  assert.equal(legacy.timer.status, "unconfirmed");
  assert.equal(legacy.pending.length, 0);

  const entry = { mode: "focus", duration: 1500, id: newId(), retryAt: 0 };
  writeTimerState(storage, timerKey("alice"), { ...legacy, timer: readyTimer("break"), pending: [entry] });
  const restored = readTimerState(storage, "alice");
  assert.equal(restored.timer.status, "ready");
  assert.equal(restored.timer.mode, "break");
  assert.equal(restored.pending.length, 1);
  assert.equal(restored.pending[0].id, entry.id);
  assert.equal(restored.pending[0].duration, entry.duration);
});
