const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function loadHelper() {
  const source = fs.readFileSync(
    path.join(__dirname, "../src/lib/feedback-prompt.ts"),
    "utf8",
  );
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  vm.runInNewContext(outputText, { exports, require: () => { throw new Error("unexpected require"); } });
  return exports;
}

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
    _raw: data,
  };
}

test("exige onboarding completado y 3 sesiones separadas por al menos 6 h", () => {
  const fp = loadHelper();
  const storage = memoryStorage();
  const t0 = 1_700_000_000_000;

  fp.recordFeedbackSession("u1", t0, storage);
  fp.recordFeedbackSession("u1", t0 + 1000, storage); // misma sesión
  assert.equal(fp.readFeedbackPromptState("u1", storage).state.sessions, 1);

  fp.recordFeedbackSession("u1", t0 + fp.FEEDBACK_SESSION_GAP_MS + 1, storage);
  assert.equal(
    fp.shouldShowFeedbackPrompt({ userId: "u1", pathname: "/", onboardingCompleted: true, now: t0 + fp.FEEDBACK_SESSION_GAP_MS + 1, storage }),
    false,
  );

  const t3 = t0 + (fp.FEEDBACK_SESSION_GAP_MS + 1) * 2;
  fp.recordFeedbackSession("u1", t3, storage);
  assert.equal(
    fp.shouldShowFeedbackPrompt({ userId: "u1", pathname: "/", onboardingCompleted: false, now: t3, storage }),
    false,
  );
  assert.equal(
    fp.shouldShowFeedbackPrompt({ userId: "u1", pathname: "/", onboardingCompleted: true, now: t3, storage }),
    true,
  );
});

test("respeta cooldown de posponer (7d), envío (14d) y desactivación permanente", () => {
  const fp = loadHelper();
  const storage = memoryStorage();
  const t0 = 1_700_000_000_000;
  for (let i = 0; i < 3; i++) {
    fp.recordFeedbackSession("u1", t0 + i * (fp.FEEDBACK_SESSION_GAP_MS + 1), storage);
  }
  const now = t0 + 3 * fp.FEEDBACK_SESSION_GAP_MS;

  fp.dismissFeedbackPrompt("u1", now, storage);
  assert.equal(fp.shouldShowFeedbackPrompt({ userId: "u1", pathname: "/", onboardingCompleted: true, now: now + 1000, storage }), false);
  assert.equal(fp.shouldShowFeedbackPrompt({ userId: "u1", pathname: "/", onboardingCompleted: true, now: now + fp.FEEDBACK_DISMISS_COOLDOWN_MS + 1, storage }), true);

  fp.markFeedbackPromptSubmitted("u1", now, storage);
  assert.equal(fp.shouldShowFeedbackPrompt({ userId: "u1", pathname: "/", onboardingCompleted: true, now: now + fp.FEEDBACK_DISMISS_COOLDOWN_MS + 1, storage }), false);
  assert.equal(fp.shouldShowFeedbackPrompt({ userId: "u1", pathname: "/", onboardingCompleted: true, now: now + fp.FEEDBACK_SUBMIT_COOLDOWN_MS + 1, storage }), true);

  fp.optOutFeedbackPrompt("u1", storage);
  assert.equal(fp.shouldShowFeedbackPrompt({ userId: "u1", pathname: "/", onboardingCompleted: true, now: now + 365 * 86_400_000, storage }), false);
});

test("aísla cuentas A y B y bloquea rutas sensibles o JSON corrupto", () => {
  const fp = loadHelper();
  const storage = memoryStorage();
  const t0 = 1_700_000_000_000;
  for (let i = 0; i < 3; i++) {
    fp.recordFeedbackSession("a", t0 + i * (fp.FEEDBACK_SESSION_GAP_MS + 1), storage);
  }
  fp.optOutFeedbackPrompt("b", storage);

  assert.equal(fp.shouldShowFeedbackPrompt({ userId: "a", pathname: "/planner", onboardingCompleted: true, now: t0, storage }), true);
  assert.equal(fp.shouldShowFeedbackPrompt({ userId: "b", pathname: "/planner", onboardingCompleted: true, now: t0, storage }), false);

  for (const route of ["/login", "/focus", "/library/abc", "/office/doc-1"]) {
    assert.equal(fp.shouldShowFeedbackPrompt({ userId: "a", pathname: route, onboardingCompleted: true, now: t0, storage }), false, route);
  }

  storage.setItem(fp.feedbackPromptStorageKey("corrupt"), "{not-json");
  assert.equal(fp.recordFeedbackSession("corrupt", t0, storage), null);
  assert.equal(storage.getItem(fp.feedbackPromptStorageKey("corrupt")), "{not-json");
  assert.equal(fp.shouldShowFeedbackPrompt({ userId: "corrupt", pathname: "/", onboardingCompleted: true, now: t0, storage }), false);
});
