const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');
const vm = require('node:vm');

function compile(module) {
  return ts.transpileModule(fs.readFileSync(path.join(__dirname, `../src/lib/${module}.ts`), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
}

const gamificationCode = compile('gamification');

function loadGamification(values = new Map(), { now = new Date(2026, 11, 16, 12), save = (id, value) => values.set(id, value) } = {}) {
  const xp = {};
  const events = [];
  const window = {
    localStorage: { getItem: id => values.get(id) ?? null, setItem: save },
    dispatchEvent: event => events.push(event),
  };
  class CustomEvent {
    constructor(type, { detail } = {}) {
      Object.assign(this, { type, detail });
    }
  }
  class Clock extends Date {
    constructor(...args) {
      super(...(args.length ? args : [now]));
    }
  }
  vm.runInNewContext(gamificationCode, { exports: xp, window, CustomEvent, Event: CustomEvent, Date: Clock });
  return { xp, events };
}

test('La curva de EXP conserva los niveles y su progreso', () => {
  const { xp } = loadGamification();
  assert.equal(xp.getLevelInfo(0).level, 1);
  assert.equal(xp.xpForLevel(2), 100);
  assert.equal(xp.xpForLevel(10), 4500);
  assert.equal(xp.getLevelInfo(105).progress, 0.025);
  for (let level = 2; level <= xp.MAX_LEVEL; level += 1) {
    const threshold = xp.xpForLevel(level);
    assert.equal(xp.getLevelInfo(threshold - 1).level, level - 1);
    assert.equal(xp.getLevelInfo(threshold).level, level);
  }
  for (let level = 1; level <= 13; level += 1) {
    assert.equal(xp.xpForLevel(level), 50 * (level - 1) * level);
  }
  assert.equal(xp.xpForLevel(50) - xp.xpForLevel(49), 1200);
  const max = xp.getLevelInfo(xp.xpForLevel(xp.MAX_LEVEL) + 25);
  assert.equal(max.level, xp.MAX_LEVEL);
  assert.equal(max.progress, 1);
  assert.equal(max.toNext, 0);
  assert.equal(xp.getNextReward(7).name, 'Sticker Corona');
  assert.equal(xp.getNextReward(9), null);
});

test('La gamificación conserva progreso, premios, recibos y datos antiguos', () => {
  const key = 'autopilot:gamification:ana';
  const outfitKey = 'autopilot:cookie-outfit:ana';
  const noticeKey = 'autopilot:cookie-notified-level:ana';
  const values = new Map([
    [key, JSON.stringify({
      xp: 970, awardedTasks: ['previa'], awardedFocusSessions: ['anterior'],
      equippedBadge: 'badge-architect', equippedTheme: null,
      legacyField: 'se conserva',
    })],
    [outfitKey, '{"eyes":"glasses"}'],
    [noticeKey, '8'],
  ]);
  const { xp, events } = loadGamification(values);
  assert.equal(xp.awardTaskXp('ana', 'previa'), false);
  xp.awardFocusXp('ana', 'anterior');
  assert.equal(events.length, 0);

  assert.equal(xp.awardTaskXp('ana', 'nueva'), true);
  xp.awardFocusXp('ana', 'actual');
  assert.deepEqual(events.map(event => event.type), [xp.XP_EVENT, xp.XP_EVENT, xp.LEVEL_UP_EVENT]);
  assert.deepEqual(events.slice(0, 2).map(event => event.detail.amount), [15, 25]);
  assert.equal(events[1].detail.previousLevel, 4);
  assert.equal(events[2].detail.level, 5);
  assert.deepEqual(Array.from(events[2].detail.unlocked, reward => reward.id), ['theme-aurora']);
  assert.equal(xp.setEquippedTheme('ana', 'theme-aurora'), true);
  assert.equal(events.at(-1).type, xp.COSMETICS_EVENT);
  assert.equal(xp.setEquippedBadge('ana', null), true);
  assert.equal(events.at(-1).type, xp.COSMETICS_EVENT);
  assert.equal(xp.setEquippedBadge('ana', 'badge-architect'), true);
  assert.equal(events.filter(event => event.type === xp.COSMETICS_EVENT).length, 3);
  assert.ok(xp.getUnlockedStickers(5).some(sticker => sticker.id === 'rocket'));
  assert.equal(xp.parseStickerMessage(xp.stickerMessage('rocket')).id, 'rocket');

  const reloaded = loadGamification(values);
  assert.equal(reloaded.xp.awardTaskXp('ana', 'nueva'), false);
  reloaded.xp.awardFocusXp('ana', 'actual');
  assert.equal(reloaded.events.length, 0);
  assert.deepEqual(JSON.parse(values.get(key)), {
    xp: 1010, awardedTasks: ['previa', 'nueva'], awardedFocusSessions: ['anterior', 'actual'],
    equippedBadge: 'badge-architect', equippedTheme: 'theme-aurora',
    studyDays: [20261216], legacyField: 'se conserva',
  });
  assert.equal(reloaded.xp.awardTaskXp('leo', 'nueva'), true);
  reloaded.xp.awardFocusXp('leo', 'actual');
  assert.equal(reloaded.xp.getGamification('leo').xp, 40);
  assert.equal(reloaded.xp.getGamification('ana').xp, 1010);
  assert.equal(reloaded.xp.getGamification('leo').equippedBadge, null);
  assert.equal(reloaded.xp.getGamification('leo').equippedTheme, null);
  assert.equal(values.get(outfitKey), '{"eyes":"glasses"}');
  assert.equal(values.get(noticeKey), '8');
});

test('La meta semanal cuenta días distintos sin otorgar XP extra ni borrar logros al cambiar de semana', () => {
  const values = new Map();
  const onDay = (month, day) => loadGamification(values, { now: new Date(2026, month - 1, day, 12) }).xp;
  const saturday = onDay(12, 26);
  saturday.awardTaskXp('ana', 'primera');
  const monday = onDay(12, 28);
  monday.awardTaskXp('ana', 'segunda');
  monday.awardFocusXp('ana', 'enfoque');
  assert.equal(monday.getStudyDaysThisWeek(monday.getGamification('ana').studyDays), 1);
  const friday = loadGamification(values, { now: new Date(2027, 0, 1, 12) }).xp;
  friday.awardTaskXp('ana', 'tercera');
  const sunday = loadGamification(values, { now: new Date(2027, 0, 3, 12) }).xp;
  sunday.awardXp('ana', 10, 'Minijuego');
  assert.equal(sunday.getStudyDaysThisWeek(sunday.getGamification('ana').studyDays), 2);
  sunday.awardTaskXp('ana', 'cuarta');
  sunday.awardTaskXp('ana', 'quinta');
  assert.equal(sunday.getStudyDaysThisWeek(sunday.getGamification('ana').studyDays), 3);
  const nextMonday = loadGamification(values, { now: new Date(2027, 0, 4, 12) }).xp;
  const state = nextMonday.getGamification('ana');
  assert.equal(nextMonday.getStudyDaysThisWeek(state.studyDays), 0);
  assert.deepEqual(Array.from(nextMonday.getStudyMilestones(state), milestone => milestone.count), [5, 1]);
  assert.equal(state.xp, 110);
});

test('La tarea conserva sus recibos antiguos y solo notifica cuando la escritura funciona', () => {
  const key = 'autopilot:gamification:ana';
  const tasks = Array.from({ length: 2000 }, (_, i) => String(i));
  const values = new Map([[key, JSON.stringify({ xp: 500, awardedTasks: tasks })]]);
  const { xp, events } = loadGamification(values, { save: () => { throw new Error('Cuota'); } });
  assert.equal(xp.awardTaskXp('ana', 'nueva'), false);
  assert.throws(() => xp.awardFocusXp('ana', 'sesión nueva'), /No se pudo guardar/);
  assert.equal(events.length, 0);
  assert.equal(values.get(key), JSON.stringify({ xp: 500, awardedTasks: tasks }));

  const { xp: retried } = loadGamification(values);
  assert.equal(retried.awardTaskXp('ana', 'nueva'), true);
  assert.equal(retried.awardTaskXp('ana', '0'), false);
  retried.awardFocusXp('ana', 'sesión nueva');
  assert.equal(retried.getGamification('ana').xp, 540);
});
