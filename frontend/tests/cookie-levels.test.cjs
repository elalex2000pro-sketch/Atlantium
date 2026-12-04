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
const cookieCode = compile('cookie-rewards');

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
  return { xp, events, window, CustomEvent };
}

function load(values) {
  const { xp, events, window, CustomEvent } = loadGamification(values);
  const cookie = {};
  vm.runInNewContext(cookieCode, { exports: cookie, window, CustomEvent, require: id => {
    assert.equal(id, './gamification');
    return xp;
  } });
  return { xp, cookie, events };
}

test('Cookie usa la curva existente y respeta todos los umbrales', () => {
  const { xp, cookie } = load();
  assert.equal(xp.getLevelInfo(0).level, 1);
  assert.equal(xp.xpForLevel(2), 100);
  assert.equal(xp.xpForLevel(10), 4500);
  const expected = [['glasses', 2], ['headphones', 4], ['graduation-cap', 6], ['scarf', 8], ['crown', 10]];
  assert.deepEqual(Array.from(cookie.COOKIE_REWARDS, reward => [reward.id, reward.level]), expected);
  for (const [index, [, level]] of expected.entries()) {
    const threshold = xp.xpForLevel(level);
    assert.equal(cookie.getCookieRewards(xp.getLevelInfo(threshold - 1).level).filter(r => r.unlocked).length, index);
    assert.equal(cookie.getCookieRewards(xp.getLevelInfo(threshold).level).filter(r => r.unlocked).length, index + 1);
  }
});

test('El XP previo se conserva y cada subida se anuncia una vez por usuario', () => {
  const values = new Map([['autopilot:gamification:ana', JSON.stringify({
    xp: 90, awardedTasks: ['previa'], equippedBadge: null, equippedTheme: 'theme-aurora',
  })]]);
  const { xp, cookie, events } = load(values);
  assert.equal(cookie.claimCookieLevelNotice('ana', 1, 1), null);
  xp.awardTaskXp('ana', 'nueva');
  const event = events.find(item => item.type === xp.XP_EVENT).detail;
  assert.equal(xp.getGamification('ana').xp, 105);
  assert.equal(xp.getGamification('ana').equippedTheme, 'theme-aurora');
  assert.equal(xp.getLevelInfo(event.xp).progress, 0.025);
  const claim = () => cookie.claimCookieLevelNotice(event.userId, event.previousLevel, event.level);
  assert.deepEqual(Array.from(claim(), reward => reward.id), ['glasses']);
  assert.equal(claim(), null);
  const reloaded = load(values);
  assert.equal(reloaded.cookie.getCookieRewards(reloaded.xp.getLevelInfo(reloaded.xp.getGamification('ana').xp).level)[0].unlocked, true);
  assert.equal(reloaded.cookie.claimCookieLevelNotice('ana', 1, 2), null);
  assert.deepEqual(Array.from(reloaded.cookie.claimCookieLevelNotice('leo', 1, 2), reward => reward.id), ['glasses']);
  assert.deepEqual(Array.from(reloaded.cookie.claimCookieLevelNotice('ana', 2, 6), reward => reward.id), ['headphones', 'graduation-cap']);
});

test('El equipo combina huecos, reemplaza gorro por corona y permite quitar', () => {
  const profile = JSON.stringify({ xp: 4500, equippedTheme: 'theme-aurora', awardedTasks: ['previa'] });
  const values = new Map([['autopilot:gamification:ana', profile]]);
  const { cookie, events } = load(values);
  for (const { id } of cookie.COOKIE_REWARDS) assert.equal(cookie.setCookieRewardEquipped('ana', id, true), true);
  const ready = ['glasses', 'headphones', 'scarf', 'crown'];
  assert.deepEqual(Array.from(cookie.getEquippedCookieRewards('ana')), ready);
  assert.deepEqual(Array.from(load(values).cookie.getEquippedCookieRewards('ana')), ready);
  assert.deepEqual(Array.from(cookie.getEquippedCookieRewards('leo')), []);
  assert.equal(cookie.setCookieRewardEquipped('ana', 'graduation-cap', false), true);
  assert.deepEqual(Array.from(cookie.getEquippedCookieRewards('ana')), ready);
  assert.equal(cookie.setCookieRewardEquipped('ana', 'crown', false), true);
  assert.deepEqual(Array.from(cookie.getEquippedCookieRewards('ana')), ready.slice(0, 3));
  assert.equal(values.get('autopilot:gamification:ana'), profile);
  assert.equal(events.at(-1).type, cookie.COOKIE_OUTFIT_EVENT);
});

test('El equipo ignora accesorios bloqueados, desconocidos y en el hueco equivocado', () => {
  const values = new Map([
    ['autopilot:gamification:ana', JSON.stringify({ xp: 100 })],
    ['autopilot:cookie-outfit:ana', JSON.stringify({ eyes: 'glasses', head: 'crown', ears: 'glasses', neck: 'desconocido' })],
  ]);
  const { cookie, events } = load(values);
  assert.deepEqual(Array.from(cookie.getEquippedCookieRewards('ana')), ['glasses']);
  assert.equal(cookie.setCookieRewardEquipped('ana', 'headphones', true), false);
  assert.equal(cookie.setCookieRewardEquipped('ana', 'desconocido', true), false);
  assert.equal(events.length, 0);
  values.set('autopilot:cookie-outfit:ana', '{');
  assert.deepEqual(Array.from(cookie.getEquippedCookieRewards('ana')), []);
});

test('La gamificación conserva progreso, premios y recibos sin cargar Cookie', () => {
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
