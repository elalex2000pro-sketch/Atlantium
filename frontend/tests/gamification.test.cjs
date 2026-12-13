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

function loadGamification(values = new Map()) {
  const xp = {};
  const events = [];
  const window = {
    localStorage: { getItem: id => values.get(id) ?? null, setItem: (id, value) => values.set(id, value) },
    dispatchEvent: event => events.push(event),
  };
  class CustomEvent {
    constructor(type, { detail } = {}) {
      Object.assign(this, { type, detail });
    }
  }
  vm.runInNewContext(gamificationCode, { exports: xp, window, CustomEvent, Event: CustomEvent });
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
  assert.equal(xp.getLevelInfo(xp.xpForLevel(xp.MAX_LEVEL + 1)).level, xp.MAX_LEVEL);
});

test('La gamificación conserva progreso, premios, recibos y datos antiguos', () => {
  const key = 'autopilot:gamification:ana';
  const outfitKey = 'autopilot:cookie-outfit:ana';
  const noticeKey = 'autopilot:cookie-notified-level:ana';
  const values = new Map([
    [key, JSON.stringify({
      xp: 970, awardedTasks: ['previa'], awardedFocusSessions: ['anterior'],
      equippedBadge: 'badge-architect', equippedTheme: null,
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
