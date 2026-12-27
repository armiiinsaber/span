// Typing in Safari's engine: Playwright's WebKit with an iPhone profile. Every field gets real
// keystrokes, a whole email pasted as one insert, an autocorrect style replacement, and IME
// composition, and each must leave the full value in the field and the field itself in place.
// A suggestion on iOS lands in two steps into the same element, so a field that is redrawn after
// the first step keeps only the first letter; the replacement check copies that. Skipped when
// Playwright's WebKit is not installed (npx playwright install webkit).
const test = require('node:test');
const assert = require('node:assert');

process.env.MOCK_DELAY = '4';
const { createApp } = require('../server');
const { createDb } = require('../lib/db');
const mock = require('../lib/mock');
const { startFake } = require('./fake-supabase');

let webkit, devices;
try { ({ webkit, devices } = require('playwright')); } catch {}

let browser = null, why = false;
test.before(async () => {
  if (!webkit) { why = 'needs playwright'; return; }
  try { browser = await webkit.launch(); } catch { why = 'needs Playwright WebKit (npx playwright install webkit)'; }
});
test.after(async () => { if (browser) await browser.close(); });

// Each way text can arrive, run on the element the keyboard holds. Returns what the page shows after.
async function arrive(page, sel, how, text) {
  if (how === 'type') { await page.locator(sel).click(); await page.locator(sel).fill(''); await page.locator(sel).pressSequentially(text, { delay: 15 }); }
  else if (how === 'paste') { await page.locator(sel).click(); await page.locator(sel).fill(''); await page.keyboard.insertText(text); }
  else await page.evaluate(({ sel, how, text }) => {
    const el = document.querySelector(sel);
    el.focus();
    el.value = '';
    const fire = (type, init) => el.dispatchEvent(new InputEvent(type, { bubbles: true, cancelable: type === 'beforeinput', ...init }));
    if (how === 'replace') {
      // An autocorrect or QuickType suggestion: the first letter, then the rest, into the same element.
      fire('beforeinput', { inputType: 'insertReplacementText', data: text });
      el.value = text.slice(0, 1);
      fire('input', { inputType: 'insertReplacementText', data: text.slice(0, 1) });
      el.value = text;
      fire('input', { inputType: 'insertReplacementText', data: text });
    } else {
      // IME composition: marked text grows, then commits.
      el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
      for (let i = 1; i <= text.length; i++) {
        el.value = text.slice(0, i);
        fire('input', { inputType: 'insertCompositionText', data: text.slice(0, i), isComposing: true });
      }
      el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: text }));
    }
  }, { sel, how, text });
  await page.waitForTimeout(60);
  return page.evaluate(sel => document.querySelector(sel).value, sel);
}
const HOWS = ['type', 'paste', 'replace', 'compose'];

// desktop: a window with a mouse and a physical keyboard. noClient: a server with no Claude set up.
async function setup(keysSignedIn, { empty = false, desktop = false, noClient = false, width = 390, height = 844, theme = 'light', current = null, more = {} } = {}) {
  const fake = await startFake();
  const db = createDb(fake.databaseUrl);
  const server = createApp({ client: noClient ? null : mock, db, chatPerTenMinutes: 1000, anthropicKey: noClient ? '' : 'sk-ant-test', databaseUrl: fake.databaseUrl, supabase: { url: fake.url, anonKey: fake.anonKey, serviceKey: fake.serviceKey, jwtSecret: fake.jwtSecret } }).listen(0);
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}/`;
  const context = await browser.newContext(desktop ? { viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false } : { ...devices['iPhone 15'], viewport: { width, height } });
  const page = await context.newPage();
  await page.goto(base);
  const config = { url: fake.url, anonKey: fake.anonKey };
  if (keysSignedIn) {
    const who = await fake.user('typing@example.com', { first_name: 'Ana', last_name: 'Silva', username: 'ana.typing' });
    const d = new Date(); d.setDate(d.getDate() - 3);
    const start = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const state = empty ? { v: 1, seen: true, next: null, spans: [], owner: who.user.id, settings: { checkin: '23:59', theme }, current, ...more } : { v: 1, seen: true, next: null, spans: [], owner: who.user.id, settings: { checkin: '23:59', theme: 'light' },
      current: { id: 'c1', start, status: 'live', notes: {}, log: [], chat: [], summary: '', summarizedUpTo: 0, checked: [], checkin: {}, intentions: [{ id: 'run', name: 'Run', type: 'do', tag: '', target: 3 }], occurrences: [{ intention_id: 'run', day: 4, done: false, detail: '' }] } };
    // The page already open saves its own state a moment later; stop it before writing ours.
    await page.evaluate(({ config, session, state }) => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function () {};
      set.call(localStorage, 'deka.config', JSON.stringify(config));
      set.call(localStorage, 'deka.session', JSON.stringify(session));
      set.call(localStorage, 'deka.v1', JSON.stringify(state));
    }, { config, session: { access_token: who.access_token, refresh_token: who.refresh_token, expires_at: who.expires_at, user: { id: who.user.id, email: who.user.email } }, state });
  } else await page.evaluate(config => localStorage.setItem('deka.config', JSON.stringify(config)), config);
  await page.goto(base);
  const done = async () => { await context.close(); server.close(); await db.end(); await fake.stop(); };
  return { page, fake, done };
}

// Every way of typing leaves the whole value, in the same element, and nothing redraws the form.
async function checkFields(page, fields) {
  for (const [sel, text] of fields) {
    for (const how of HOWS) {
      const before = await page.evaluateHandle(s => document.querySelector(s), sel);
      const got = await arrive(page, sel, how, text);
      assert.equal(got, text, `${sel} by ${how}`);
      assert.equal(await page.evaluate(([s, el]) => document.querySelector(s) === el, [sel, before]), true, `${sel} by ${how}: the field was never replaced`);
    }
  }
}

test('sign in, sign up and the code: every way of typing keeps the whole value', async t => {
  if (why) return t.skip(why);
  const { page, fake, done } = await setup(false);
  try {
    await page.waitForSelector('#email');
    assert.equal(await page.evaluate(() => document.getElementById('barIn').innerHTML), '', 'no header mark on sign in');
    await checkFields(page, [['#email', 'kai.moreau@example.com']]);
    assert.equal(await page.locator('.auth [type=submit]').isDisabled(), false, 'the button follows the field');
    await page.click('[data-a=auth-go][data-v=signup]');
    await page.waitForSelector('#first');
    assert.equal(await page.evaluate(() => document.getElementById('barIn').innerHTML), '', 'no header mark on sign up');
    await checkFields(page, [['#first', 'Kai'], ['#last', 'Moreau'], ['#username', 'Kai.Moreau'], ['#email', 'kai@example.com'], ['#confirm', 'kai@example.com']]);
    // A composed username is not tidied while it is typed, only once the field is left.
    assert.equal(await page.inputValue('#username'), 'kai.moreau', 'left for the email fields, so already tidy');
    await arrive(page, '#username', 'compose', 'Kai.Moreau');
    assert.equal(await page.inputValue('#username'), 'Kai.Moreau');
    await page.locator('#username').focus(); await page.locator('#first').focus();
    assert.equal(await page.inputValue('#username'), 'kai.moreau', 'lowercase once the field is left');
    await page.waitForFunction(() => /Available/.test(document.getElementById('note-username').textContent));
    assert.equal(await page.locator('.auth [type=submit]').isDisabled(), false);
    // The attributes iOS reads for autofill and suggestions.
    const attrs = await page.evaluate(() => Object.fromEntries(['first', 'last', 'username', 'email', 'confirm'].map(id => { const e = document.getElementById(id); return [id, ['type', 'autocomplete', 'autocapitalize', 'autocorrect', 'spellcheck', 'inputmode'].map(a => e.getAttribute(a)).join(' ')]; })));
    assert.deepEqual(attrs, {
      first: 'text given-name words   ',
      last: 'text family-name words   ',
      username: 'text username none off false ',
      email: 'email email none off false email',
      confirm: 'email email none off false email',
    });
    // Selection and callouts are on for fields, whatever the page around them says.
    const css = await page.evaluate(() => [...document.querySelectorAll('input')].map(i => [getComputedStyle(i).webkitUserSelect, getComputedStyle(i).webkitTouchCallout || 'default']));
    assert.ok(css.every(([sel, call]) => sel === 'text' && call !== 'none'), JSON.stringify(css));
    // The code: typed, pasted, suggested from Mail, or composed, it is read whole.
    await page.click('.auth [type=submit]');
    await page.waitForSelector('#code');
    assert.deepEqual(await page.evaluate(() => { const c = document.getElementById('code'); return [c.getAttribute('inputmode'), c.getAttribute('autocomplete')]; }), ['numeric', 'one-time-code']);
    for (const how of HOWS) {
      const el = await page.evaluateHandle(() => document.getElementById('code'));
      await arrive(page, '#code', how, '12345');
      assert.equal(await page.inputValue('#code'), '12345', `code by ${how}`);
      assert.equal(await page.evaluate(e => document.getElementById('code') === e, el), true);
    }
    const code = fake.codeFor('kai@example.com');
    await page.evaluate(() => { document.getElementById('code').value = ''; });
    await page.locator('#code').click();
    await page.keyboard.insertText(code);
    await page.waitForSelector('.choose', { timeout: 8000 });
  } finally { await done(); }
});

test('the account sheet, the composer and the thumbs down field keep every word', async t => {
  if (why) return t.skip(why);
  const { page, done } = await setup(true);
  try {
    await page.waitForSelector('#msg');
    // The composer keeps normal suggestions.
    assert.deepEqual(await page.evaluate(() => { const m = document.getElementById('msg'); return [m.getAttribute('autocorrect'), m.getAttribute('spellcheck'), m.getAttribute('autocapitalize')]; }), [null, null, null]);
    await checkFields(page, [['#msg', 'Keep day five light please']]);
    await page.fill('#msg', 'keep day 5 free');
    await page.click('#dock .send');
    await page.waitForSelector('.msg.deka [data-a=rate][data-v=down]', { timeout: 8000 });
    await page.waitForTimeout(1300);
    await page.click('.msg.deka [data-a=rate][data-v=down]');
    await page.waitForSelector('#fbText');
    await checkFields(page, [['#fbText', 'I wanted day five light, not empty']]);
    await page.click('#sheet [data-a=sheet-close]');
    // Name and username in Profile.
    await page.click('[data-a=more]'); await page.click('#sheet [data-a=go-profile]');
    await page.click('[data-a=edit-account]');
    await page.waitForSelector('#sheet #username');
    await checkFields(page, [['#sheet #first', 'Anna'], ['#sheet #last', 'Silva Costa'], ['#sheet #username', 'anna.costa']]);
    // A day's notes.
    await page.click('#sheet [data-a=sheet-close]');
    await page.click('[data-tab=days]');
    await page.click('.day[data-day="4"] .dl');
    await page.waitForSelector('#note-4');
    await checkFields(page, [['#note-4', 'Slept well, legs heavy']]);
  } finally { await done(); }
});

test('autofilled fields look like any other field, in light and dark', async t => {
  if (why) return t.skip(why);
  const { page, done } = await setup(false);
  try {
    await page.waitForSelector('#email');
    for (const theme of ['light', 'dark']) {
      await page.evaluate(th => { document.documentElement.dataset.theme = th; }, theme);
      const r = await page.evaluate(() => {
        const rules = [];
        for (const sheet of document.styleSheets) for (const rule of sheet.cssRules) if (rule.selectorText && /autofill/.test(rule.selectorText)) rules.push(rule);
        const field = document.getElementById('email');
        const out = { selectors: rules.map(x => x.selectorText), valid: [] };
        for (const sel of ['input:-webkit-autofill', 'input:autofill']) { try { field.matches(sel); out.valid.push(sel); } catch {} }
        // What an autofilled field gets: the same declarations, on a field in the same place.
        const probe = field.cloneNode(); probe.id = 'probe'; field.parentNode.appendChild(probe);
        out.fields = rules.map(rule => {
          probe.style.cssText = rule.style.cssText;
          const cs = getComputedStyle(probe);
          return { shadow: cs.boxShadow, fill: cs.webkitTextFillColor, caret: cs.caretColor, border: `${cs.borderBottomStyle} ${cs.borderBottomWidth} ${cs.borderBottomColor}` };
        });
        probe.remove();
        const plain = getComputedStyle(field);
        out.page = getComputedStyle(document.body).backgroundColor;
        out.ink = getComputedStyle(document.body).color;
        out.border = `${plain.borderBottomStyle} ${plain.borderBottomWidth} ${plain.borderBottomColor}`;
        return out;
      });
      assert.deepEqual(r.valid, ['input:-webkit-autofill', 'input:autofill'], 'WebKit knows both selectors');
      assert.equal(r.selectors.length, 2, 'one rule for each, so neither can drop the other');
      for (const sel of r.selectors) for (const state of ['', ':hover', ':focus', ':active']) assert.ok(sel.includes(`autofill${state},`) || sel.endsWith(`autofill${state}`), `${sel} covers ${state || 'rest'}`);
      for (const f of r.fields) {
        assert.ok(f.shadow.startsWith(r.page) && /inset/.test(f.shadow), `${theme}: the page color over the yellow, got ${f.shadow}`);
        assert.equal(f.fill, r.ink, `${theme}: text in ink`);
        assert.equal(f.caret, r.ink, `${theme}: caret in ink`);
        assert.equal(f.border, r.border, `${theme}: the same underline`);
      }
      assert.equal(r.page, theme === 'dark' ? 'rgb(20, 19, 15)' : 'rgb(245, 243, 236)');
    }
  } finally { await done(); }
});

// A keyboard, as WebKit sees one: the visual viewport shrinks, and iOS may also pan it down by
// offsetTop to keep the composer in view. The layout viewport stays as it was.
const keyboard = (page, { kb = 336, pan = 0 } = {}) => page.evaluate(({ kb, pan }) => {
  const vv = window.visualViewport, full = document.documentElement.clientHeight;
  Object.defineProperty(vv, 'height', { configurable: true, get: () => full - kb });
  Object.defineProperty(vv, 'offsetTop', { configurable: true, get: () => pan });
  vv.dispatchEvent(new Event('resize'));
}, { kb, pan });
const noKeyboard = page => page.evaluate(() => {
  const vv = window.visualViewport;
  delete vv.height; delete vv.offsetTop;
  document.activeElement && document.activeElement.blur();
  vv.dispatchEvent(new Event('resize'));
});
const layout = page => page.evaluate(() => {
  const r = el => el.getBoundingClientRect();
  const vv = window.visualViewport, dock = r(document.getElementById('dock')), tabs = document.getElementById('tabs');
  const empty = document.querySelector('.chat-empty.float');
  const e = empty && r(empty.querySelector('.mk')), h = empty && r(empty.querySelector('h1'));
  return {
    kb: document.body.classList.contains('kb'),
    visibleTop: vv.offsetTop, visibleBottom: vv.offsetTop + vv.height,
    dockTop: dock.top, dockBottom: dock.bottom,
    tabs: getComputedStyle(tabs).visibility, tabsTop: r(tabs).top,
    empty: empty ? { top: e.top, bottom: h.bottom, mid: (e.top + h.bottom) / 2, shown: getComputedStyle(empty).display !== 'none' && h.height > 0 } : null,
    header: r(document.querySelector('.bar')).bottom,
  };
});

test('with the keyboard up: the empty chat stays centred in view, the tab bar slides away, the composer sits on the keyboard', async t => {
  if (why) return t.skip(why);
  const { page, done } = await setup(true, { empty: true });
  try {
    await page.waitForSelector('.chat-empty.float');
    // No keyboard: centred between the header and the composer, tabs in place.
    let l = await layout(page);
    assert.equal(l.kb, false);
    assert.equal(l.tabs, 'visible');
    assert.ok(Math.abs(l.empty.mid - (l.header + l.dockTop) / 2) < 24, `centred above the composer: ${l.empty.mid} in ${l.header} to ${l.dockTop}`);
    // The composer is one card: the text field on top, the plus on the left and send on the right below it.
    const card = await page.evaluate(() => {
      const r = sel => document.querySelector(sel).getBoundingClientRect();
      const ta = r('#msg'), plus = r('#dock [data-a=attach]'), send = r('#dock .send');
      return { textAbove: ta.bottom <= plus.top + 1 && ta.bottom <= send.top + 1, plusLeft: plus.left < ta.left + 24, sendRight: send.right > ta.right - 24, sizes: [plus.width, plus.height, send.width, send.height].map(Math.round), wide: ta.width > 250 };
    });
    assert.deepEqual(card, { textAbove: true, plusLeft: true, sendRight: true, sizes: [44, 44, 44, 44], wide: true });
    for (const pan of [0, 336]) {
      await page.focus('#msg');
      await keyboard(page, { pan });
      await page.waitForTimeout(450);
      l = await layout(page);
      assert.equal(l.kb, true, `pan ${pan}: the keyboard is seen`);
      assert.equal(l.tabs, 'hidden', `pan ${pan}: the tab bar slides away`);
      assert.ok(Math.abs(l.dockBottom - l.visibleBottom) <= 1, `pan ${pan}: the composer sits on the keyboard, ${l.dockBottom} against ${l.visibleBottom}`);
      assert.ok(l.empty.shown && l.empty.top >= l.visibleTop && l.empty.bottom <= l.dockTop, `pan ${pan}: the mark and line stay in view`);
      assert.ok(l.header > l.visibleTop && l.header < l.empty.top, `pan ${pan}: the header stays in view`);
      assert.ok(Math.abs(l.empty.mid - (l.header + l.dockTop) / 2) < 24, `pan ${pan}: centred between the header and the composer`);
      // Typing keeps it flush as the field grows.
      await page.fill('#msg', 'one\ntwo\nthree\nfour');
      await page.evaluate(() => document.getElementById('msg').dispatchEvent(new Event('input', { bubbles: true })));
      await page.waitForTimeout(100);
      l = await layout(page);
      assert.ok(Math.abs(l.dockBottom - l.visibleBottom) <= 1, `pan ${pan}: still flush as the text grows`);
      await page.fill('#msg', '');
      await noKeyboard(page);
      await page.waitForTimeout(450);
      l = await layout(page);
      assert.equal(l.kb, false);
      assert.equal(l.tabs, 'visible', `pan ${pan}: the tab bar comes back`);
      assert.ok(l.dockBottom < l.tabsTop, 'the composer floats above the tab bar again');
    }
    // The first message sent: the mark and line go.
    await page.fill('#msg', 'at least six runs');
    await page.click('#dock .send');
    await page.waitForFunction(() => !document.querySelector('.chat-empty'));
  } finally { await done(); }
});

// Reads the pixels of a PNG screenshot: 8 bit RGB or RGBA, not interlaced, as WebKit writes them.
function readPng(buf) {
  const zlib = require('zlib');
  let pos = 8, width = 0, height = 0, channels = 4;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), type = buf.toString('latin1', pos + 4, pos + 8), data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); channels = data[9] === 6 ? 4 : 3; }
    if (type === 'IDAT') idat.push(data);
    pos += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat)), stride = width * channels, px = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)], row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? px[y * stride + x - channels] : 0, b = y ? px[(y - 1) * stride + x] : 0, c = y && x >= channels ? px[(y - 1) * stride + x - channels] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pred = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f];
      px[y * stride + x] = (row[x] + pred) & 255;
    }
  }
  return { width, height, at: (x, y) => { const i = y * stride + x * channels; return [px[i], px[i + 1], px[i + 2]]; } };
}
const rgbOf = css => css.match(/\d+/g).slice(0, 3).map(Number);
const near = (a, b, tol = 3) => a.every((v, i) => Math.abs(v - b[i]) <= tol);

test('with the keyboard up, the composer carries on under the keyboard: no strip, no edge, in light and dark', async t => {
  if (why) return t.skip(why);
  const { page, done } = await setup(true);
  try {
    await page.waitForSelector('#msg');
    for (const theme of ['light', 'dark']) {
      await page.evaluate(th => { document.documentElement.dataset.theme = th; }, theme);
      // Keyboard down: the glass card above the tab bar, with no extension.
      let st = await page.evaluate(() => { const d = document.getElementById('dock'); return { after: getComputedStyle(d, '::after').content, glass: getComputedStyle(d).webkitBackdropFilter || getComputedStyle(d).backdropFilter }; });
      assert.ok(st.after === 'none' || st.after === 'normal', `${theme}: no extension with the keyboard down`);
      assert.notEqual(st.glass, 'none', `${theme}: glass with the keyboard down`);
      await page.focus('#msg');
      await keyboard(page, { kb: 336 });
      await page.waitForTimeout(450);
      const m = await page.evaluate(() => {
        const d = document.getElementById('dock'), cs = getComputedStyle(d), after = getComputedStyle(d, '::after'), r = d.getBoundingClientRect();
        const below = document.elementFromPoint(r.left + r.width / 2, r.bottom + 60);
        return {
          dockBottom: r.bottom, dockTop: r.top, full: document.documentElement.clientHeight,
          surface: cs.backgroundColor, extension: after.backgroundColor, extensionHeight: parseFloat(after.height), events: after.pointerEvents,
          page: getComputedStyle(document.body).backgroundColor, keyboard: getComputedStyle(document.documentElement).getPropertyValue('--keyboard').trim(),
          glass: cs.webkitBackdropFilter || cs.backdropFilter, borderBottom: cs.borderBottomWidth, radius: [cs.borderTopLeftRadius, cs.borderBottomLeftRadius],
          tapsBelow: Boolean(below && below.closest('#dock')),
          scroll: [document.documentElement.scrollHeight - document.documentElement.clientHeight, document.body.scrollHeight - document.body.clientHeight],
        };
      });
      assert.equal(m.surface, m.extension, `${theme}: the extension is the composer's own colour`);
      assert.deepEqual(rgbOf(m.surface), theme === 'dark' ? [44, 44, 46] : [209, 211, 217], `${theme}: the iOS keyboard surface`);
      assert.ok(m.extensionHeight >= 336 + 45 && m.dockBottom + m.extensionHeight >= m.full + 336, `${theme}: taller than the keyboard and its bar`);
      assert.equal(m.events, 'none', `${theme}: the extension takes no taps`);
      assert.equal(m.tapsBelow, false, `${theme}: a tap below the composer does not land on it`);
      assert.deepEqual(m.scroll, [0, 0], `${theme}: nothing scrolls because of it`);
      assert.equal(m.glass, 'none', `${theme}: no glass with the keyboard up`);
      assert.equal(m.borderBottom, '0px');
      assert.deepEqual(m.radius, ['26px', '0px'], `${theme}: rounded on top only`);
      // The pixels: from just inside the composer's bottom down to the bottom of the screen, where
      // iOS draws its bar and keyboard, every sample is the keyboard surface, never the page.
      const png = readPng(await page.screenshot());
      const scale = png.width / 390, surface = rgbOf(m.surface), pageBg = rgbOf(m.page);
      const seen = [];
      for (const y of [m.dockBottom - 2, m.dockBottom, m.dockBottom + 1, m.dockBottom + 3, m.dockBottom + 45, m.dockBottom + 200, m.full - 2]) {
        for (const x of [2, 60, 195, 330, 388]) {
          const c = png.at(Math.min(png.width - 1, Math.round(x * scale)), Math.min(png.height - 1, Math.round(y * scale)));
          seen.push(c);
          assert.ok(near(c, surface), `${theme}: at ${x},${Math.round(y)} ${c} is the keyboard surface ${surface}`);
          assert.ok(!near(c, pageBg, 1), `${theme}: at ${x},${Math.round(y)} no page background`);
        }
      }
      // Keyboard down again: the extension goes with it, and the card is back above the tab bar.
      await noKeyboard(page);
      await page.waitForTimeout(450);
      st = await page.evaluate(() => { const d = document.getElementById('dock'); return { after: getComputedStyle(d, '::after').content, kb: document.body.classList.contains('kb'), bottom: d.getBoundingClientRect().bottom, tabs: document.getElementById('tabs').getBoundingClientRect().top }; });
      assert.equal(st.kb, false);
      assert.ok(st.after === 'none' || st.after === 'normal', `${theme}: the extension is gone`);
      assert.ok(st.bottom < st.tabs, `${theme}: the card floats above the tab bar again`);
    }
  } finally { await done(); }
});

test('the color scheme is the resolved theme, before paint, on the root, the meta tag and every field', async t => {
  if (why) return t.skip(why);
  const { page, done } = await setup(true);
  try {
    await page.waitForSelector('#msg');
    // What the head script set before the body existed.
    await page.addInitScript(() => {
      new MutationObserver((l, o) => { if (document.body) { window.__atBody = document.documentElement.style.colorScheme || 'none'; o.disconnect(); } }).observe(document, { childList: true, subtree: true });
    });
    const read = () => page.evaluate(() => {
      const root = document.documentElement, cs = el => el && getComputedStyle(el).colorScheme;
      return { atBody: window.__atBody, inline: root.style.colorScheme, root: cs(root), meta: document.querySelector('meta[name=color-scheme]').content, composer: cs(document.getElementById('msg')), time: cs(document.getElementById('checkinTime')) };
    });
    for (const system of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: system });
      for (const choice of ['light', 'dark', 'system']) {
        const want = choice === 'system' ? system : choice;
        // The choice as a device would have it saved, then a fresh load.
        await page.evaluate(choice => {
          const set = Storage.prototype.setItem;
          Storage.prototype.setItem = function () {};
          const st = JSON.parse(localStorage.getItem('deka.v1'));
          st.settings.theme = choice;
          set.call(localStorage, 'deka.v1', JSON.stringify(st));
          set.call(localStorage, 'deka.theme', choice);
        }, choice);
        await page.reload();
        await page.waitForSelector('#msg');
        // Taps land where the layout settles once the fonts are in.
        await page.evaluate(() => document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))));
        let r = await read();
        const where = `${choice} on a ${system} phone`;
        assert.equal(r.atBody, want, `${where}: set before paint`);
        assert.equal(r.inline, want, `${where}: on the root`);
        assert.equal(r.root, want, `${where}: computed on the root`);
        assert.equal(r.meta, want, `${where}: the meta tag`);
        assert.equal(r.composer, want, `${where}: the composer`);
        // And an input in Profile.
        await page.click('[data-a=more]'); await page.click('#sheet [data-a=go-profile]');
        await page.waitForSelector('#checkinTime');
        r = await read();
        assert.equal(r.time, want, `${where}: an input in Profile`);
        await page.click('[data-a=back]');
      }
      // Match iPhone follows the phone when its appearance changes.
      await page.emulateMedia({ colorScheme: system === 'light' ? 'dark' : 'light' });
      await page.waitForTimeout(100);
      const flipped = system === 'light' ? 'dark' : 'light';
      const r = await read();
      assert.deepEqual([r.inline, r.meta, r.composer], [flipped, flipped, flipped], `Match iPhone on a ${system} phone that turns ${flipped}`);
    }
    // Changing it in Profile changes it at once.
    await page.emulateMedia({ colorScheme: 'light' });
    await page.click('[data-a=more]'); await page.click('#sheet [data-a=go-profile]');
    for (const [choice, want] of [['dark', 'dark'], ['light', 'light'], ['system', 'light']]) {
      await page.click(`[data-a=theme][data-v=${choice}]`);
      await page.waitForTimeout(250);
      const r = await read();
      assert.deepEqual([r.inline, r.root, r.meta, r.time], [want, want, want, want], `Profile set to ${choice}`);
    }
  } finally { await done(); }
});

const sentCount = page => page.evaluate(() => document.querySelectorAll('.msg.user').length);

test('on a phone the return key makes a new line and only the send button sends', async t => {
  if (why) return t.skip(why);
  const { page, done } = await setup(true, { empty: true });
  try {
    await page.waitForSelector('#msg');
    assert.equal(await page.evaluate(() => matchMedia('(hover: none) and (pointer: coarse)').matches), true, 'a touch screen');
    assert.equal(await page.getAttribute('#msg', 'enterkeyhint'), 'enter', 'return, not a send arrow');
    await page.click('#msg');
    await page.keyboard.type('one');
    await page.keyboard.press('Enter');
    await page.keyboard.type('two');
    assert.equal(await page.inputValue('#msg'), 'one\ntwo');
    assert.equal(await sentCount(page), 0, 'return never sends');
    await page.click('#dock .send');
    await page.waitForFunction(() => document.querySelector('.msg.user .bt'));
    assert.equal(await page.evaluate(() => document.querySelector('.msg.user .bt').textContent), 'one\ntwo');
    await page.waitForFunction(() => document.querySelector('.msg.deka') && !document.querySelector('#chat[aria-busy]'), null, { timeout: 8000 });
  } finally { await done(); }
});

test('with a physical keyboard Enter sends and Shift Enter makes a new line, and composing never sends', async t => {
  if (why) return t.skip(why);
  const { page, done } = await setup(true, { empty: true, desktop: true });
  try {
    await page.waitForSelector('#msg');
    assert.equal(await page.evaluate(() => matchMedia('(hover: hover) and (pointer: fine)').matches), true, 'a mouse and a keyboard');
    assert.equal(await page.getAttribute('#msg', 'enterkeyhint'), 'send');
    await page.click('#msg');
    await page.keyboard.type('first line');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('second');
    assert.equal(await page.inputValue('#msg'), 'first line\nsecond');
    assert.equal(await sentCount(page), 0);
    // An input method confirming a word with Enter: no send, while composing or on its 229 key.
    const composed = await page.evaluate(() => {
      const t = document.getElementById('msg');
      t.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      const a = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: true });
      t.dispatchEvent(a);
      t.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'x' }));
      const b = new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true, cancelable: true });
      t.dispatchEvent(b);
      return [a.defaultPrevented, b.defaultPrevented];
    });
    assert.deepEqual(composed, [false, false]);
    await page.waitForTimeout(100);
    assert.equal(await sentCount(page), 0, 'composing never sends');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.msg.user .bt'));
    assert.equal(await page.evaluate(() => document.querySelector('.msg.user .bt').textContent), 'first line\nsecond');
    assert.equal(await page.inputValue('#msg'), '');
    await page.waitForFunction(() => document.querySelector('.msg.deka') && !document.querySelector('#chat[aria-busy]'), null, { timeout: 8000 });
  } finally { await done(); }
});

test('the composer grows a line at a time to about 8 lines, then scrolls, flush on the keyboard', async t => {
  if (why) return t.skip(why);
  const { page, done } = await setup(true, { empty: true });
  try {
    await page.waitForSelector('#msg');
    await page.focus('#msg');
    await keyboard(page, { kb: 336 });
    await page.waitForTimeout(400);
    await page.waitForTimeout(300);
    const heights = [];
    for (let n = 1; n <= 12; n++) {
      await page.fill('#msg', Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n'));
      await page.evaluate(() => document.getElementById('msg').dispatchEvent(new Event('input', { bubbles: true })));
      await page.waitForTimeout(60);
      const m = await page.evaluate(() => {
        const t = document.getElementById('msg'), d = document.getElementById('dock').getBoundingClientRect(), vv = window.visualViewport;
        return { h: t.clientHeight, scrolls: t.scrollHeight > t.clientHeight + 1, overflow: getComputedStyle(t).overflowY, flush: Math.abs(d.bottom - (vv.offsetTop + vv.height)) <= 1 };
      });
      heights.push(m.h);
      assert.equal(m.flush, true, `${n} lines: still on the keyboard`);
      if (n <= 8) assert.equal(m.scrolls, false, `${n} lines: all showing`);
      else assert.deepEqual([m.scrolls, m.overflow], [true, 'auto'], `${n} lines: scrolls inside`);
    }
    for (let i = 1; i < 8; i++) assert.ok(heights[i] > heights[i - 1], `line ${i + 1} grows it`);
    for (let i = 8; i < 12; i++) assert.equal(heights[i], heights[7], `line ${i + 1} does not`);
    const lh = await page.evaluate(() => parseFloat(getComputedStyle(document.getElementById('msg')).lineHeight));
    assert.ok(Math.abs(heights[2] - heights[1] - lh) <= 1, `each line adds one line height, ${lh} px`);
    assert.ok(Math.abs(heights[7] - (lh * 8 + 12)) <= 2, `8 lines tall at most, got ${heights[7]}`);
  } finally { await done(); }
});

test('a setup error stays short, and Details lists which setting fails, with no values', async t => {
  if (why) return t.skip(why);
  const { page, done } = await setup(true, { empty: true, noClient: true });
  try {
    await page.waitForSelector('#msg');
    await page.fill('#msg', 'plan it');
    await page.click('#dock .send');
    await page.waitForSelector('.msg-error');
    assert.equal(await page.evaluate(() => document.querySelector('.msg-error span').textContent), 'Deka is not set up yet.');
    await page.click('.msg-error [data-a=setup-details]');
    await page.waitForSelector('#sheet .list.health li');
    const rows = await page.evaluate(() => [...document.querySelectorAll('#sheet .list.health li')].map(li => [li.querySelector('.hn').textContent, li.querySelector('.hv').firstChild.textContent, li.querySelector('.hd').textContent.replace(/ /g, ' ')]));
    assert.deepEqual(rows.map(r => r[0]), ['ANTHROPIC_API_KEY', 'SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_SECRET_KEY', 'DATABASE_URL']);
    assert.deepEqual(rows[0], ['ANTHROPIC_API_KEY', 'Fail', 'missing']);
    assert.ok(rows.slice(1).every(r => r[1] === 'Pass'), JSON.stringify(rows));
    assert.equal(await page.evaluate(() => document.getElementById('sheetTitle').textContent), 'Setup');
  } finally { await done(); }
});


/* Motion. The page writes down where everything is on every frame, and no frame may show a hidden or
   floating composer, a blank thread, or a jump of the header, the brief or a card. */
const record = page => page.evaluate(() => {
  const F = window.frames0 = []; window.recording = true;
  const box = el => { if (!el) return null; const r = el.getBoundingClientRect(), c = getComputedStyle(el); return { top: r.top, bottom: r.bottom, h: r.height, left: r.left, opacity: Number(c.opacity), seen: c.visibility === 'visible' && c.display !== 'none' && r.height > 0 }; };
  window.composer0 = document.getElementById('msg');
  const tick = () => {
    const sc = document.getElementById('scroller'), chat = document.getElementById('chat'), users = document.querySelectorAll('.msg.user'), say = [...document.querySelectorAll('.msg.deka .say')].pop();
    F.push({
      t: performance.now(), dock: box(document.getElementById('dock')), same: document.getElementById('msg') === window.composer0, value: document.getElementById('msg').value,
      visible: visualViewport.offsetTop + visualViewport.height, header: box(document.querySelector('.bar')), brand: box(document.querySelector('.brand')), brief: box(document.getElementById('briefSlot')), briefLine: box(document.querySelector('.brief')),
      empty: box(document.querySelector('.chat-empty')), users: users.length, user: box(users[users.length - 1]), say: box(say), wait: Boolean(say && say.classList.contains('wait')), stage: say && say.querySelector('.stage') ? say.querySelector('.stage').textContent : '', words: say ? say.querySelector('.t').textContent : '',
      cards: [...document.querySelectorAll('.msg.deka:last-child .cards > *')].map(box), rows: document.querySelectorAll('.msg.deka:last-child .gr:not(.ph)').length, meter: (document.querySelector('.msg.deka:last-child .meter .ml') || {}).textContent || '',
      scroll: sc.scrollTop, end: sc.scrollHeight - sc.clientHeight, chat: box(chat),
    });
    if (window.recording) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
});
const recorded = page => page.evaluate(() => new Promise(r => requestAnimationFrame(() => { window.recording = false; r(window.frames0); })));
// A keyboard that iOS reports in several steps, as it does on some versions. The other tests use one.
const slowKeyboard = (page, kb = 336) => page.evaluate(kb => new Promise(done => {
  const vv = window.visualViewport, full = document.documentElement.clientHeight, t0 = performance.now();
  let h = full;
  Object.defineProperty(vv, 'height', { configurable: true, get: () => h });
  const step = () => { const p = Math.min(1, (performance.now() - t0) / 250); h = full - Math.round(kb * p); vv.dispatchEvent(new Event('resize')); if (p < 1) requestAnimationFrame(step); else done(); };
  step();
}), kb);
const most = (F, get) => Math.max(0, ...F.slice(1).map((f, i) => Math.abs(get(f) - get(F[i]))));

test('frame by frame: the composer rides up with the keyboard, the header stays, and the empty chat eases with it', async t => {
  if (why) return t.skip(why);
  for (const how of ['one step', 'many steps']) {
    const { page, done } = await setup(true, { empty: true });
    try {
      await page.waitForSelector('.chat-empty.float'); await page.waitForTimeout(700);
      await page.evaluate(() => { const f = HTMLElement.prototype.focus; window.asked = []; HTMLElement.prototype.focus = function (o) { window.asked.push([this.id, Boolean(o && o.preventScroll)]); return f.call(this, o); }; });
      await record(page);
      await page.tap('#msg');
      assert.equal(await page.evaluate(() => document.activeElement.id), 'msg');
      assert.deepEqual(await page.evaluate(() => window.asked), [['msg', true]], 'focused without letting the page scroll');
      if (how === 'one step') await keyboard(page); else await slowKeyboard(page);
      await page.waitForTimeout(600);
      const F = await recorded(page);
      for (const f of F) {
        assert.ok(f.same && f.dock.seen && f.dock.opacity === 1, `${how}: the composer is there on every frame and is never rebuilt`);
        assert.ok(f.empty.seen && f.empty.opacity === 1 && f.empty.h > 100, `${how}: the mark and line are there on every frame`);
      }
      assert.equal(most(F, f => f.header.top), 0, `${how}: the header never moves`);
      const ys = F.map(f => f.dock.bottom), mids = F.map(f => (f.empty.top + f.empty.bottom) / 2);
      for (const [name, list] of [['composer', ys], ['mark and line', mids]]) {
        assert.ok(list.every((y, i) => !i || y <= list[i - 1] + 1), `${how}: the ${name} only goes up`);
        assert.ok(new Set(list.map(Math.round)).size >= 5, `${how}: the ${name} moves over several frames, ${new Set(list.map(Math.round)).size}`);
      }
      assert.ok(Math.abs(F.at(-1).dock.bottom - F.at(-1).visible) <= 1, `${how}: flush on the keyboard`);
      // Both move together: the mark is at its place when the composer is.
      const settled = list => list.findIndex(y => Math.abs(y - list.at(-1)) < 1);
      assert.ok(Math.abs(settled(ys) - settled(mids)) <= 2, `${how}: one motion`);
    } finally { await done(); }
  }
});

test('frame by frame: sending, waiting and the card, with the keyboard up', async t => {
  if (why) return t.skip(why);
  const pace = mock.pace;
  const { page, done } = await setup(true, { empty: true });
  try {
    mock.pace = { think: 1600, row: 160, tool: 300 };
    await page.waitForSelector('.chat-empty.float');
    await page.tap('#msg'); await keyboard(page); await page.waitForTimeout(400);
    await page.fill('#msg', 'six runs, gym eight times, music five times, rentletter eight times, date night once, see mom five times');
    await page.waitForTimeout(150);
    await record(page);
    await page.tap('#dock .send');
    await page.waitForFunction(() => document.querySelector('.goals-card .btn.primary'), null, { timeout: 15000 });
    await page.waitForTimeout(2200);
    const F = await recorded(page);
    const at = F.findIndex(f => f.value === '');
    assert.ok(at >= 0, 'sent');
    for (const f of F) assert.ok(f.same && f.dock.seen && f.dock.opacity === 1 && Math.abs(f.dock.bottom - f.visible) <= 1, 'the composer is flush on the keyboard on every frame');
    for (const f of F.slice(at)) assert.ok(f.users === 1 && f.user.seen && f.user.opacity === 1, 'the message is in the thread from the frame the composer clears');
    assert.equal(F.slice(0, at).some(f => f.users), false);
    // The empty state fades: seen after the send, at less and less, then gone.
    const fade = F.slice(at).filter(f => f.empty).map(f => f.empty.opacity);
    assert.ok(fade.length >= 4 && fade.every((o, i) => !i || o <= fade[i - 1] + .01) && fade.some(o => o > .1 && o < .9), `the empty state fades, ${fade.map(o => o.toFixed(2))}`);
    // Waiting: something is always in view, and the words follow the server's steps.
    const wait = F.slice(at).filter(f => f.wait);
    assert.ok(wait.length > 10 && wait.every(f => f.say.seen && (f.stage || f.cards.length)), 'the waiting line always says something');
    assert.deepEqual([...new Set(F.map(f => f.stage).filter(Boolean))], ['Sending', 'Reading your message', 'Checking your ten days']);
    // The brief's place never changes size, so nothing under it moves when it comes in.
    assert.equal(most(F, f => f.brief.h), 0, 'the brief keeps its place');
    assert.equal(F[0].briefLine, null); assert.ok(F.at(-1).briefLine.seen, 'and the brief comes in there');
    const inThread = get => f => get(f).top + f.scroll;
    assert.equal(Math.round(most(F, inThread(f => f.header))), 0, 'the header does not move in the page');
    // The message settles from 10 px below its place and nothing in the thread moves after that.
    assert.ok(most(F.slice(at), inThread(f => f.user)) <= 10, 'the message never jumps');
    // The card: its frame first, one card the whole way, always in the same place, rows a few at a time.
    const first = F.findIndex(f => f.cards.length), C = F.slice(first);
    assert.ok(C[0].rows === 0, 'the frame comes before any row');
    for (const f of C) assert.ok(f.cards.length === 1 && f.cards[0].seen, 'one card, on every frame');
    assert.ok(most(C, f => f.cards[0].top + f.scroll) <= 6, `the card stays where its frame was, ${most(C, f => f.cards[0].top + f.scroll)}`);
    assert.ok(most(C, f => f.cards[0].h) <= 40, `the card never changes height at once, ${most(C, f => f.cards[0].h)}`);
    // All but the two trim buttons, whose place is added once the goals are seen to be too many.
    const lows = C.slice(20).map(f => f.cards[0].h), final = C.at(-1).cards[0].h;
    assert.ok(Math.min(...lows) >= final - 64 - 24 && Math.max(...lows) <= final + 24, `the frame opens at about its final height, ${Math.min(...lows)} to ${Math.max(...lows)} for ${final}`);
    const counts = [...new Set(C.map(f => f.rows))];
    assert.deepEqual(counts, [0, 1, 2, 3, 4, 5, 6], 'the rows come one by one');
    const full = C.findIndex(f => f.rows === 6), load = C.findIndex(f => /breathe|Full|full/.test(f.meter));
    assert.ok(load > full, 'the load meter is last');
    // The view: only ever down, in small steps, ending with the newest content just above the composer.
    const S = F.slice(at).map(f => f.scroll);
    assert.ok(S.every((y, i) => !i || y >= S[i - 1] - 1), `the view never goes back, ${JSON.stringify(F.slice(at).filter((f, i, l) => i && f.scroll < l[i - 1].scroll - 1).slice(0, 12).map(f => [Math.round(f.t - F[at].t), Math.round(f.scroll), Math.round(f.end), Math.round(f.cards[0] ? f.cards[0].h : 0), f.rows, f.meter]))}`);
    assert.ok(most(F.slice(at), f => f.scroll) <= 140, `the view glides, ${most(F.slice(at), f => f.scroll)}`);
    assert.ok(F.at(-1).cards[0].bottom <= F.at(-1).dock.top && F.at(-1).dock.top - F.at(-1).cards[0].bottom < 100, 'the card ends just above the composer');
  } finally { mock.pace = pace; await done(); }
});

test('frame by frame: a plan arrives in its frame, and folding the card above moves nothing', async t => {
  if (why) return t.skip(why);
  const pace = mock.pace;
  const { page, done } = await setup(true, { empty: true });
  try {
    await page.waitForSelector('.chat-empty.float');
    const idle = () => page.waitForFunction(() => !document.querySelector('#chat[aria-busy]') && !document.querySelector('.say .mk.live'));
    await page.fill('#msg', 'four runs, gym three times, music twice'); await page.tap('#dock .send'); await idle();
    await page.waitForTimeout(1500);
    mock.pace = { think: 300, row: 50, tool: 900 };
    await page.fill('#msg', 'plan it');
    await record(page);
    await page.tap('#dock .send');
    await page.waitForSelector('[data-a=confirm]'); await page.waitForTimeout(1500);
    const F = await recorded(page), C = F.slice(F.findIndex(f => f.cards.length && f.users === 2));
    for (const f of C) assert.ok(f.cards.length === 1 && f.cards[0].seen, 'one card, on every frame');
    assert.ok(most(C, f => f.cards[0].h) <= 40, 'the plan fills its frame');
    assert.ok(Math.abs(C[0].cards[0].h - C.at(-1).cards[0].h) <= 50, `the frame opens at about its final height, ${C[0].cards[0].h} and ${C.at(-1).cards[0].h}`);
    assert.ok(most(F, f => f.dock.bottom) === 0, 'the composer does not move');
    // The goals card above folds to a chip when the plan comes: on the screen the message stays put.
    assert.ok(most(C, f => f.user.top) <= 45, `the thread does not jump, ${most(C, f => f.user.top)}`);
  } finally { mock.pace = pace; await done(); }
});

/* What is pinned or floating never covers something to tap, at every width, in both themes. */
const SIZES = [[320, 568, 253], [390, 844, 336], [430, 932, 346]];
// Every one finishes and cleans up before the first failure is reported.
const allOf = async list => { const bad = (await Promise.allSettled(list)).find(x => x.status === 'rejected'); if (bad) throw bad.reason; };
const everySize = run => allOf(SIZES.flatMap(([width, height, kb]) => ['light', 'dark'].map(theme => run({ width, height, kb, theme, at: `${width} ${theme}` }))));
// The buttons of the newest card: where they are, what is around them, and what a finger would hit.
const buttons = page => page.evaluate(() => {
  const r = el => { const b = el.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right }; };
  const card = [...document.querySelectorAll('#chat > .msg:last-child .card')].pop(), list = [...card.querySelectorAll('.row .btn')], toast = document.querySelector('.toast');
  const hit = b => { const q = b.getBoundingClientRect(); return [[.5, .5], [.1, .15], [.9, .15], [.1, .85], [.9, .85]].every(([x, y]) => b.contains(document.elementFromPoint(q.left + q.width * x, q.top + q.height * y))); };
  const brief = document.querySelector('.brief-line');
  return { names: list.map(b => b.textContent), hit: list.every(hit), btn: { top: Math.min(...list.map(b => r(b).top)), bottom: Math.max(...list.map(b => r(b).bottom)) }, card: r(card), brief: brief && getComputedStyle(brief).visibility !== 'hidden' ? r(brief) : { top: 0, bottom: 0 }, folded: !document.querySelector('.brief.open'), oneLine: r(brief).bottom - r(brief).top < 50, toast: toast ? r(toast).top : null, dock: r(document.getElementById('dock')).top };
});
function clear(m, at) {
  const foot = m.toast ?? m.dock;
  assert.equal(m.hit, true, `${at}: every part of each button can be tapped, ${JSON.stringify(m)}`);
  assert.ok(m.btn.top >= m.brief.bottom && m.btn.bottom <= foot && m.card.bottom <= foot, `${at}: the buttons are clear, ${JSON.stringify(m)}`);
  assert.ok(m.folded && m.oneLine, `${at}: the brief is its one line`);
  // Whenever the whole card fits, the whole card shows.
  if (m.card.bottom - m.card.top <= foot - m.brief.bottom - 24) assert.ok(m.card.top >= m.brief.bottom, `${at}: the card fits, so all of it shows, ${JSON.stringify(m)}`);
}

for (const [up, size] of [[true], [false], [true, 23]]) test(`no pinned line or toast covers a card to answer, keyboard ${up ? 'up' : 'down'}${size ? ', large text' : ''}, at 320, 390 and 430 in both themes`, async t => {
  if (why) return t.skip(why);
  await everySize(async ({ width, height, kb, theme, at }) => {
    const { page, done } = await setup(true, { empty: true, width, height, theme });
    try {
      await page.waitForSelector('.chat-empty.float');
      if (size) await page.evaluate(size => { document.documentElement.style.fontSize = `${size}px`; dispatchEvent(new Event('resize')); }, size);
      if (up) { await page.tap('#msg'); await keyboard(page, { kb }); await page.waitForTimeout(400); }
      await page.fill('#msg', 'six runs, gym eight times, music five times, rentletter eight times, date night once, see mom five times');
      await page.tap('#dock .send');
      await page.waitForSelector('[data-a=trim-use]'); await page.waitForTimeout(1500);
      let m = await buttons(page);
      assert.deepEqual(m.names, ['Use trim', 'Keep mine']); assert.ok(m.toast, `${at}: Goals updated shows`);
      clear(m, `${at}, with the toast`);
      await page.waitForFunction(() => !document.querySelector('.toast'), null, { timeout: 12000 }); await page.waitForTimeout(700);
      clear(await buttons(page), `${at}, once it goes`);
      // The keyboard coming up over a card that is waiting.
      if (!up) { await page.tap('#msg'); await keyboard(page, { kb }); await page.waitForTimeout(900); clear(await buttons(page), `${at}, when the keyboard comes up`); }
      await page.tap('[data-a=trim-use]');
      await page.waitForSelector('[data-a=confirm]'); await page.waitForTimeout(1500);
      m = await buttons(page);
      assert.deepEqual(m.names, ['Confirm', 'Tweak']);
      clear(m, `${at}, the plan`);
    } finally { await done(); }
  });
});

test('the Days tab says the same day as the brief before there is a plan, at 320, 390 and 430 in both themes', async t => {
  if (why) return t.skip(why);
  const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const span = (start, occurrences = []) => ({ id: 'p1', start, status: 'planning', notes: {}, log: [], chat: [], summary: '', summarizedUpTo: 0, checked: [], checkin: {}, intentions: [{ id: 'run', name: 'Run', type: 'do', tag: '', target: 3 }], occurrences });
  const look = async page => {
    const brief = await page.evaluate(() => (document.querySelector('.brief-line') || {}).textContent || '');
    await page.tap('[data-tab=days]');
    return { brief, ...await page.evaluate(() => {
      const main = document.getElementById('main'), t = el => (el ? el.textContent.replace(/\u00a0/g, ' ').trim() : null), sc = document.getElementById('scroller');
      const rows = [...document.querySelectorAll('.day')], b = document.querySelector('.no-plan .btn'), q = b && b.getBoundingClientRect();
      return { title: t(main.querySelector('h1')), all: t(main), today: rows.map((r, i) => (r.classList.contains('today') ? i + 1 : 0)).filter(Boolean), first: t(rows[0].querySelector('.dd')), rows: rows.length, rings: document.querySelectorAll('.open-day').length,
        button: t(b), tall: q ? q.height : 0, hit: b ? b.contains(document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)) : null, wide: sc.scrollWidth - sc.clientWidth };
    }) };
  };
  await everySize(async ({ width, height, theme, at }) => {
    const open = current => setup(true, { empty: true, width, height, theme, current });
    // Nothing said yet, goals with no plan, and goals first given two days ago: all start today.
    for (const [name, current] of [['nothing yet', null], ['goals', span(day(0))], ['older goals', span(day(-2))]]) {
      const { page, done } = await open(current);
      try {
        await page.waitForSelector('#msg');
        const m = await look(page), w = `${at}, ${name}`;
        if (current) assert.match(m.brief, /^Day 1 of 10,/, w);
        assert.equal(m.title, 'Day 1', w); assert.deepEqual(m.today, [1], w); assert.equal(m.first, 'Today', w);
        assert.equal(m.rows, 10, w); assert.equal(m.rings, 9, `${w}: each day is quietly empty`);
        assert.equal(m.all.match(/No plan yet/g).length, 1, `${w}: said once`);
        assert.doesNotMatch(m.all, /Not started|Draft|Starts in/, w);
        assert.ok(m.button === 'Open chat' && m.tall >= 44 && m.hit && m.wide === 0, `${w}: a real button`);
        await page.tap('.no-plan .btn');
        assert.equal(await page.evaluate(() => document.querySelector('[data-tab=chat]').getAttribute('aria-current')), 'page', `${w}: it opens the chat`);
      } finally { await done(); }
    }
    const { page, done } = await open(span(day(3)));
    try {
      await page.waitForSelector('#msg');
      const m = await look(page);
      assert.match(m.brief, /^Starts in 3 days,/, at);
      assert.equal(m.title, 'Starts in 3 days', at); assert.deepEqual(m.today, [], at); assert.equal(m.all.match(/No plan yet/g).length, 1, at);
    } finally { await done(); }
  });
});

/* Every button's words stay on one line: at 320, 390 and 430, in both themes, at the default text size,
   the largest ordinary iOS size (23), and two of its accessibility sizes (33 and 53). */
const TEXT = [17, 23, 33, 53];
// Lines of a list that can be tapped hold a name and details, like any list, and names are the person's own.
const ROWS = '.item, .goal, .sum, .choice, .s, .strip10, .dl, .pick button, .sent button';
const measure = page => page.evaluate(({ ROWS }) => {
  const bad = [], seen = [], icons = [];
  const wide = document.documentElement.clientWidth;
  for (const b of document.querySelectorAll('button, [role=button]')) {
    const id = b.dataset.a || b.dataset.tab || b.type;
    const q = b.getBoundingClientRect();
    if (!q.width || !q.height || getComputedStyle(b).visibility === 'hidden') continue;
    seen.push(id);
    if (b.matches(ROWS)) continue;
    const lines = [], walk = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
    let clipped = '';
    for (let n; (n = walk.nextNode());) {
      if (!n.data.trim() || n.parentElement.closest('.sr, .doc')) continue;
      const own = n.parentElement.closest('.bl, .cn');
      const box = own && own.getBoundingClientRect();
      const g = document.createRange(); g.selectNodeContents(n);
      for (const c of g.getClientRects()) {
        if (c.width < 1) continue;
        // Whole parts of the brief's line that have no room are left out, below the line.
        if (box && c.top >= box.bottom - 2) continue;
        lines.push(c);
        if (!own && (c.left < q.left - .5 || c.right > q.right + .5)) clipped = 'runs out of its button';
      }
    }
    if (!lines.length) { icons.push(id); continue; }
    // Two rects are on one line when they overlap for most of their height.
    const wraps = lines.some(c => { const a = lines[0]; return Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top) < Math.min(a.height, c.height) * .5; });
    const words = b.textContent.trim();
    if (wraps) bad.push(`"${words}" wraps`);
    if (clipped) bad.push(`"${words}" ${clipped}`);
    if (b.scrollWidth > b.clientWidth + 1) bad.push(`"${words}" is cut`);
    if (!b.closest('.tray') && (q.left < -.5 || q.right > wide + .5)) bad.push(`"${words}" runs off the screen`);
  }
  // Buttons side by side share the width evenly; stacked, each takes all of it.
  for (const row of document.querySelectorAll('.card .row:not(.ph-row)')) {
    const l = [...row.querySelectorAll('.btn')].map(b => b.getBoundingClientRect());
    if (l.length > 1 && (Math.abs(l[0].width - l[1].width) > 1 || (l[0].top !== l[1].top && Math.abs(l[0].width - row.clientWidth) > 1))) bad.push(`"${row.textContent}" is uneven`);
  }
  return { bad, seen };
}, { ROWS });

test('no button label wraps, in any state, at any width, theme or text size', async t => {
  if (why) return t.skip(why);
  const seen = new Set(), bad = new Map();
  const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const goal = (id, name, target = 3, extra = {}) => ({ id, name, type: 'do', tag: '', target, ...extra });
  const goals = [goal('run', 'Run'), goal('letter', 'Write a long letter to grandmother Ana', 9), goal('mom', 'See mom', 5), goal('dinner', 'Dinner', 1, { type: 'fixed', day: 6, time: '19:00' })];
  const occ = [1, 4, 7].map(d => ({ intention_id: 'run', day: d, done: d === 1, detail: '' })).concat([2, 4].map(d => ({ intention_id: 'letter', day: d, done: false, detail: '' })));
  const span = (start, extra = {}) => ({ id: 'p1', start, status: 'planning', notes: {}, log: [], chat: [], summary: '', summarizedUpTo: 0, checked: [], checkin: {}, brief: { rules: [], questions: ['One?', 'Two?'] }, intentions: goals, occurrences: [], ...extra });
  const say = (id, extra = {}) => ({ id, role: 'deka', text: 'Fine.', ts: 1, ...extra });
  const rows = goals.slice(0, 3).map(g => ({ ...g, op: 'add', category: 'body', icon: 'run', was: null }));
  const trim = { trims: [{ goal_id: 'mom', requested: 5, suggested: 4 }] };
  const plan = status => ({ type: 'proposal', id: `card-${status}`, target: 'current', occurrences: [1, 2, 3].map(d => ({ goal_id: 'run', day: d, detail: '' })), summary: 'Runs early.', changes: [], changed_days: [], status, moved: null });
  const load = { req: 3.7, sug: 2.8 };
  // One walk through the app: each stop is measured at every width, theme and text size.
  const walk = async (opts, steps) => {
    const { page, fake, done } = await setup(opts.signedIn !== false, { empty: true, ...opts });
    const look = async name => {
      await page.waitForTimeout(60);
      for (const [width, height] of SIZES) {
        await page.setViewportSize({ width, height });
        for (const theme of ['light', 'dark']) for (const size of TEXT) {
          await page.evaluate(({ theme, size }) => { document.documentElement.dataset.theme = theme; document.documentElement.style.fontSize = `${size}px`; }, { theme, size });
          const m = await measure(page);
          m.seen.forEach(a => seen.add(a));
          for (const b of m.bad) { const k = `${name}: ${b}`; bad.set(k, [...(bad.get(k) || []), `${width} ${theme} ${size}`]); }
        }
      }
      await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
      await page.setViewportSize({ width: 390, height: 844 });
    };
    const tap = sel => page.evaluate(sel => { const b = [...document.querySelectorAll(sel)].pop(); if (!b) throw new Error(`no ${sel}`); b.click(); }, sel);
    try { await page.emulateMedia({ reducedMotion: 'reduce' }); await page.waitForSelector('main button, #msg'); await steps({ page, fake, look, tap }); }
    catch (err) { err.message = `${opts.name}: ${err.message}`; throw err; }
    finally { await done(); }
  };
  await allOf([
    walk({ name: 'signed out', signedIn: false }, async ({ page, fake, look, tap }) => {
      const words = async w => { await page.evaluate(w => { document.querySelector('.auth [type=submit]').textContent = w; }, w); await look(w); };
      await look('sign in'); await words('Sending the code');
      await tap('[data-a=auth-go][data-v=signup]'); await look('sign up');
      await tap('[data-a=auth-go][data-v=start]');
      await fake.user('typing@example.com', { first_name: 'Ana', last_name: 'Silva', username: 'ana.typing' });
      await page.fill('#email', 'typing@example.com');
      await tap('.auth [type=submit]'); await page.waitForSelector('#code'); await look('code');
    }),
    walk({ name: 'first run', more: { seen: false } }, async ({ look }) => look('intro')),
    walk({ name: 'theme', more: { settings: { checkin: '23:59' } } }, async ({ look }) => look('theme')),
    walk({ name: 'nothing yet' }, async ({ page, look, tap }) => {
      await look('empty chat');
      await tap('[data-a=attach]'); await look('add menu'); await tap('[data-a=layer-close]');
      await page.setInputFiles('#pickFiles', { name: 'a very long file name for a note.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF') });
      await page.waitForSelector('[data-a=att-rm]'); await look('a file waiting');
      const photo = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = c.height = 40; c.getContext('2d').fillRect(0, 0, 40, 40); return c.toDataURL('image/png').split(',')[1]; });
      await page.setInputFiles('#pickPhotos', { name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from(photo, 'base64') });
      await page.waitForFunction(() => document.querySelectorAll('[data-a=att-rm]').length === 2);
      await page.fill('#msg', 'keep day 5 free'); await tap('#dock .send');
      await page.waitForSelector('[data-a=regen]', { timeout: 15000 }); await look('a reply');
      await page.waitForSelector('.sent img[src]'); await page.evaluate(() => document.querySelector('.sent img').closest('button').click()); await page.waitForSelector('.viewer'); await look('photo'); await tap('.viewer .icon-btn');
      await tap('[data-tab=days]'); await look('days, no plan');
      await tap('[data-tab=goals]'); await look('goals, none');
      await tap('[data-a=add-int]'); await look('new goal');
      await tap('[data-a=sheet-close]');
      await tap('[data-a=more]'); await look('menu');
      await tap('[data-a=new-deka]'); await look('new deka, nothing to bring');
    }),
    walk({ name: 'a waiting trim', current: span(day(0), { chat: [say('m1', { cards: [{ type: 'goals', rows, load, trim }] })] }) }, async ({ look, tap }) => {
      await look('trim'); await tap('[data-a=brief]'); await look('brief open');
    }),
    walk({ name: 'a waiting plan', current: span(day(0), { chat: [
      ...Array.from({ length: 12 }, (_, i) => say(`f${i}`)),
      say('m0', { cards: [plan('confirmed'), plan('replaced'), plan('stale'), { type: 'goals', rows, load, trim: { ...trim, choice: 'keep' } }, { type: 'goals', rows, load, trim }] }),
      say('m1', { cards: [plan('open')] }),
      { id: 'u1', role: 'user', text: 'hello', ts: 2 },
      say('m2', { text: '', error: 'The reply stopped.', category: 'cut' }), say('m3', { text: '', error: 'Claude is not set up.', errorKind: 'setup' })] }) }, async ({ page, look, tap }) => {
      await look('plan'); await tap('[data-a=fold]'); await tap('[data-a=card-toggle]'); await tap('[data-a=why]');
      await tap('[data-card=card-open] [data-a=card-day]'); await look('all open');
      await tap('[data-a=setup-details]'); await page.waitForTimeout(300); await look('setup'); await tap('[data-a=sheet-close]');
      await tap('[data-a=rate][data-v=down]'); await look('feedback'); await tap('[data-a=sheet-close]');
      await page.evaluate(() => { const b = document.querySelector('[data-hold]'), q = b.getBoundingClientRect(); b.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: q.left + 5, clientY: q.top + 5 })); });
      await page.waitForTimeout(700); await look('message menu');
      await page.evaluate(() => document.querySelector('[data-a=layer-close]')?.click());
      await tap('[data-tab=days]'); await look('days, plan waiting');
    }),
    walk({ name: 'a running deka', current: span(day(-3), { status: 'live', occurrences: occ, chat: [say('m1', { cards: [{ type: 'log', day: 4, span: 'p1', entries: [{ goal_id: 'run', status: 'done' }, { goal_id: 'letter', status: 'missed' }] }] })] }),
      more: { spans: [{ ...span(day(-20), { id: 'old', status: 'done', closed: day(-11), endedDay: 10, occurrences: occ, chat: [say('o1')] }) }] } }, async ({ page, look, tap }) => {
      await look('log');
      await tap('[data-tab=days]'); await look('days, running');
      await tap('[data-a=open-day]'); await look('a day'); await tap('[data-a=sheet-close]');
      await tap('[data-tab=goals]'); await look('goals');
      await tap('[data-a=edit-int][data-iid=run]'); await look('edit a goal');
      await tap('[data-a=pick][data-day="4"]'); await tap('[data-a=delete-int]'); await tap('[data-a=icon-open]'); await look('edit, all open'); await tap('[data-a=sheet-close]');
      await tap('[data-a=more]'); await tap('[data-a=go-past]'); await look('past');
      await tap('[data-a=open-past]'); await look('past, open'); await tap('[data-a=open-thread]'); await look('past chat');
      await tap('[data-a=back]'); await page.waitForTimeout(300);
      await tap('[data-a=more]'); await tap('[data-a=go-profile]'); await look('profile');
      await tap('[data-a=edit-account]'); await look('name'); await tap('[data-a=sheet-close]');
      await tap('[data-a=more]'); await tap('[data-a=new-deka]'); await look('new deka');
      await tap('[data-a=nd-end][data-v=plain]'); await look('new deka, goals');
      await tap('[data-a=nd-goals][data-v=full]'); await page.waitForTimeout(100); await look('undo');
    }),
    walk({ name: 'review day', current: span(day(-9), { status: 'live', occurrences: occ, reviewOpened: true, chat: [say('m1', { recap: true, text: '', skipped: 'offline' })] }) }, async ({ look, tap }) => {
      await look('recap'); await tap('[data-tab=days]'); await look('days, review');
    }),
    walk({ name: 'ended', current: span(day(-30), { status: 'live', occurrences: occ }) }, async ({ look }) => look('ended')),
  ]);
  const list = [...bad].map(([k, at]) => `${k} (${at.length}: ${at.slice(0, 4).join(', ')})`);
  assert.equal(list.length, 0, `every label is on one line, inside its button:\n${list.join('\n')}`);
  // Every kind of button in the page's source was on screen for this, so a new one cannot slip by.
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '../public/index.html'), 'utf8');
  const all = new Set([...source.matchAll(/<button[^>]*?data-a="([a-z-]+)"/g)].map(m => m[1]));
  assert.deepEqual([...all].filter(a => !seen.has(a)), [], 'every button was looked at');
});

for (const up of [false, true]) test(`a drafted plan says Plan not confirmed on Days until it is confirmed${up ? ', keyboard up' : ''}, at 320, 390 and 430 in both themes`, async t => {
  if (why) return t.skip(why);
  const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const run = { id: 'run', name: 'Run', type: 'do', tag: '', target: 3 }, dinner = { id: 'dinner', name: 'Dinner', type: 'fixed', tag: '', target: 1, day: 6, time: '19:00' };
  const later = Array.from({ length: 14 }, (_, i) => ({ id: `n${i}`, role: i % 2 ? 'deka' : 'user', text: 'A few more words on the plan, to be sure of it.', ts: 5 + i }));
  const plan = { type: 'proposal', id: 'draft', target: 'current', occurrences: [1, 4, 7].map(d => ({ goal_id: 'run', day: d, detail: '' })), summary: 'Runs spread out.', changes: [], changed_days: [], status: 'open', moved: null };
  const span = (chat, intentions = [run], occurrences = []) => ({ id: 'p1', start: day(0), status: 'planning', notes: {}, log: [], chat, summary: '', summarizedUpTo: 0, checked: [], checkin: {}, intentions, occurrences });
  const draft = more => span([{ id: 'u', role: 'user', text: 'three runs', ts: 1 }, { id: 'm', role: 'deka', text: 'Here is a plan.', ts: 2, cards: [plan] }, ...more]);
  const days = page => page.evaluate(() => {
    const main = document.getElementById('main'), b = document.querySelector('.no-plan .btn'), q = b && b.getBoundingClientRect(), p = document.querySelector('.no-plan p');
    return { title: main.querySelector('h1').textContent, said: (main.textContent.match(/Plan not confirmed/g) || []).length, none: /No plan yet/.test(main.textContent), first: p ? p.getBoundingClientRect().bottom < document.querySelector('.day').getBoundingClientRect().top : null,
      button: b && b.textContent, tall: q ? Math.round(q.height) : 0, hit: b ? b.contains(document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)) : null, sessions: main.querySelectorAll('.day .s').length };
  });
  await everySize(async ({ width, height, kb, theme, at }) => {
    // The plan as the newest message, and with a long talk after it, where it is folded away.
    for (const [name, more] of [['newest', []], ['buried', later]]) {
      const { page, done } = await setup(true, { empty: true, width, height, theme, current: draft(more) }), w = `${at}, ${name}`;
      try {
        await page.waitForSelector('#msg');
        await page.tap('[data-tab=days]');
        let m = await days(page);
        assert.deepEqual(m, { title: 'Day 1', said: 1, none: false, first: true, button: 'Open chat', tall: 50, hit: true, sessions: 3 }, w);
        await page.tap('.no-plan .btn'); await page.waitForTimeout(250);
        if (up) { await page.tap('#msg'); await keyboard(page, { kb }); await page.waitForTimeout(700); if (more.length) { await noKeyboard(page); await page.waitForTimeout(500); await page.tap('[data-tab=days]'); await page.tap('.no-plan .btn'); await page.waitForTimeout(250); } }
        const c = await page.evaluate(() => {
          const r = el => el.getBoundingClientRect(), card = document.querySelector('[data-card=draft]'), list = [...card.querySelectorAll('.row .btn')];
          return { tab: document.querySelector('[data-tab=chat]').getAttribute('aria-current'), names: list.map(b => b.textContent), top: r(card).top, bottom: r(card).bottom, btn: Math.min(...list.map(b => r(b).top)), brief: r(document.querySelector('.brief-line')).bottom, dock: r(document.getElementById('dock')).top,
            hit: list.every(b => b.contains(document.elementFromPoint(r(b).left + r(b).width / 2, r(b).top + r(b).height / 2))) };
        });
        assert.equal(c.tab, 'page', `${w}: the chat opens`);
        assert.deepEqual(c.names, ['Confirm', 'Tweak'], w);
        assert.ok(c.hit && c.btn >= c.brief && c.bottom <= c.dock, `${w}: at the plan, with its buttons clear, ${JSON.stringify(c)}`);
        if (c.bottom - c.top <= c.dock - c.brief - 24) assert.ok(c.top >= c.brief, `${w}: all of it, ${JSON.stringify(c)}`);
        await page.tap('[data-card=draft] [data-a=confirm]');
        await page.waitForSelector('.toast');
        if (up) { await noKeyboard(page); await page.waitForTimeout(500); }
        await page.tap('[data-tab=days]');
        m = await days(page);
        assert.deepEqual([m.title, m.said, m.none, m.button, m.sessions], ['Day 1', 0, false, null, 3], `${w}: confirming takes the line away`);
        // Undo brings the plan back to wait, and the line with it.
        await page.tap('[data-a=toast-undo]');
        assert.equal((await days(page)).said, 1, `${w}: Undo`);
      } finally { await done(); }
    }
    if (up) return;
    // A dinner on its own day is not a plan, and a plan that was replaced or no longer fits is not waiting.
    for (const [name, current] of [['only a fixed evening', span([], [run, dinner], [{ intention_id: 'dinner', day: 6, done: false, detail: '' }])], ['replaced', span([{ id: 'm', role: 'deka', text: 'Old.', ts: 2, cards: [{ ...plan, status: 'replaced' }] }])], ['goals changed since', span([{ id: 'm', role: 'deka', text: 'Old.', ts: 2, cards: [plan] }], [{ ...run, target: 5 }])]]) {
      const { page, done } = await setup(true, { empty: true, width, height, theme, current });
      try {
        await page.waitForSelector('#msg'); await page.tap('[data-tab=days]');
        const m = await days(page);
        assert.deepEqual([m.said, m.none], [0, true], `${at}, ${name}`);
      } finally { await done(); }
    }
  });
});
