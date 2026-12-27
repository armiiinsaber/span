// Deka server: checks each request's Supabase session, plans with Claude, and keeps the
// records only the server may write, usage and feedback. On Vercel this file is the one
// function. The default export is the app, and files in public/ are served by Vercel
// directly. Locally, npm start serves both.

const path = require('path');
const express = require('express');
const Anthropic = require('@anthropic-ai/sdk');
const { runChat, MODEL, checkAttachments } = require('./lib/chat');
const { verifyToken } = require('./lib/auth');
const { createDb, allowTurn } = require('./lib/db');
const { createStorage } = require('./lib/storage');
const { costOf } = require('./lib/plans');
const { classify, failureLine, WHY } = require('./lib/failure');
const { checkKeys } = require('./lib/keys');
const { createHealth, failingLine } = require('./lib/health');

const PORT = process.env.PORT || 3000;
// Hard limits, checked before any call to Claude.
const MAX_MESSAGE = 2000;
// A turn stops itself just before Vercel would stop the function (maxDuration in vercel.json), so
// the app hears that it timed out instead of losing the stream.
const TURN_MS = 110 * 1000;
const IS_PROD = process.env.NODE_ENV === 'production';

// Everything Supabase, from the environment. The new key names come first, the legacy ones after.
// anonKey is the public key the browser gets; serviceKey is the secret key, which stays here.
const SUPABASE = {
  url: (process.env.SUPABASE_URL || '').replace(/\/$/, ''),
  anonKey: process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || '',
  serviceKey: process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '',
  jwtSecret: process.env.SUPABASE_JWT_SECRET || '',
};
// Which variable each setting came from, so the setup check names the one to fix.
const NAMES = {
  publicKey: process.env.SUPABASE_PUBLISHABLE_KEY || !process.env.SUPABASE_ANON_KEY ? 'SUPABASE_PUBLISHABLE_KEY' : 'SUPABASE_ANON_KEY',
  secretKey: process.env.SUPABASE_SECRET_KEY || !process.env.SUPABASE_SERVICE_ROLE_KEY ? 'SUPABASE_SECRET_KEY' : 'SUPABASE_SERVICE_ROLE_KEY',
};
if (!SUPABASE.url || !SUPABASE.anonKey) console.warn('SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY are not set. Nobody can sign in until they are.');

// Fixed window limiter, in memory. Enough for one instance; the daily limit lives in the database.
function limiter({ windowMs, max }) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip;
    const entry = hits.get(key);
    if (!entry || now > entry.reset) {
      hits.set(key, { count: 1, reset: now + windowMs });
      return next();
    }
    if (++entry.count > max) {
      res.set('Retry-After', Math.ceil((entry.reset - now) / 1000));
      return res.status(429).json({ error: 'Too many requests. Try again in a few minutes.' });
    }
    next();
  };
}

// chatPerTenMinutes: the per address limit on chat, lowered or raised in tests.
// anthropicKey and databaseUrl are read only by the setup check.
function createApp({ client, supabase = SUPABASE, db = createDb(process.env.DATABASE_URL), storage = createStorage(supabase), fetch: fetchImpl = fetch, chatPerTenMinutes = 40, turnMs = TURN_MS,
  anthropicKey = process.env.ANTHROPIC_API_KEY || '', databaseUrl = process.env.DATABASE_URL || '', names = NAMES } = {}) {
  const app = express();
  const health = createHealth({ anthropicKey, client, url: supabase.url, publicKey: supabase.anonKey, secretKey: supabase.serviceKey, databaseUrl, names });
  // A request that failed because of the setup: one line naming each failing setting.
  const setupFailed = () => health().then(r => console.error(failingLine(r))).catch(() => console.error('[setup] the setup check itself failed'));
  // A secret key, or a legacy service_role key, never goes to the browser; a bad setup is said out loud.
  const keys = checkKeys({ publicKey: supabase.anonKey, secretKey: supabase.serviceKey });
  for (const e of keys.errors) console.error(`[config] ${e}`);
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));
  app.use((err, req, res, next) => {
    if (err && err.type === 'entity.too.large') { req.resume(); res.set('Connection', 'close'); return res.status(413).json({ error: 'That is too large to send.' }); }
    if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Bad request.' });
    next(err);
  });

  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'same-origin');
    next();
  });

  // What the app needs to talk to Supabase itself: the project URL and the public key.
  // anonKey is the publishable key, or the legacy anon key. The name stays for devices that cached it.
  app.get('/api/config', (req, res) => {
    if (supabase.anonKey && !keys.publicKey) {
      for (const e of keys.errors) console.error(`[config] ${e}`);
      setupFailed();
      return res.status(503).json({ error: 'Deka is not set up correctly.', setup: true });
    }
    res.json({ url: supabase.url, anonKey: keys.publicKey, model: MODEL });
  });

  // Everything else under /api needs a signed in person.
  app.use('/api', async (req, res, next) => {
    const token = (req.headers.authorization || '').replace(/^Bearer /, '');
    const claims = token ? await verifyToken(token, { url: supabase.url, secret: supabase.jwtSecret, apikey: keys.publicKey, fetch: fetchImpl }) : null;
    if (!claims) return res.status(401).json({ error: 'Signed out.' });
    req.user = { id: claims.sub, email: claims.email || '' };
    next();
  });

  // The app asks this when it opens and when the composer is tapped, so a sleeping server, and its
  // line to the database, are up by the time a message is sent.
  app.get('/api/session', (req, res) => {
    db.plan(req.user.id).catch(() => {});
    res.json({ ok: true, model: MODEL, ai: Boolean(client) });
  });

  // Each required setting, pass or fail, with a short reason and never a value.
  app.get('/api/health', async (req, res) => {
    const r = await health({ fresh: true });
    if (!r.ok) console.error(failingLine(r));
    res.set('Cache-Control', 'no-store').json(r);
  });

  // A thumbs up or down on a reply: a row for review, and a line in the log. Nothing goes to Claude.
  app.post('/api/feedback', limiter({ windowMs: 10 * 60 * 1000, max: 60 }), async (req, res) => {
    const b = req.body || {};
    if (![null, 'up', 'down'].includes(b.rating ?? null)) return res.status(400).json({ error: 'Unknown rating.' });
    const clip = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
    const row = { userId: req.user.id, messageId: clip(b.message_id, 80), rating: b.rating ?? null, reason: clip(b.reason, 1000), message: clip(b.message, 4000) };
    try { await db.addFeedback(row); } catch (err) { console.error('[feedback] not saved', err.message); }
    console.log(`[feedback] ${JSON.stringify({ ...row, ts: new Date().toISOString() })}`);
    res.json({ ok: true });
  });

  // One chat turn, streamed back as server sent events: stage, card and row while it
  // is worked out, then text, goals, log, proposal, summary, error, done.
  app.post('/api/chat', limiter({ windowMs: 10 * 60 * 1000, max: chatPerTenMinutes }), async (req, res) => {
    const body = req.body || {};
    if (!['planning', 'live', 'review'].includes(body.phase)) return res.status(400).json({ error: 'Unknown phase.' });
    if (!Array.isArray(body.days) || body.days.length !== 10) return res.status(400).json({ error: 'Need the 10 day mapping.' });
    if (body.message != null && typeof body.message !== 'string') return res.status(400).json({ error: 'Nothing to say.' });
    if (body.message && body.message.length > MAX_MESSAGE) return res.status(413).json({ error: 'That is a long one. Keep it under 2,000 characters and send it again.' });
    // Attachments arrive as references to the person's own folder; the server reads them itself.
    const attached = await storage.fetchAttachments(body.attachments, req.user.id).catch(() => ({ ok: false, status: 502, error: 'An attachment could not be read. Try again.' }));
    if (!attached.ok) return res.status(attached.status).json({ error: attached.error });
    const check = checkAttachments(attached.list);
    if (!check.ok) return res.status(check.status).json({ error: check.error });
    body.attachments = attached.list;
    if (!body.message && !body.event && !attached.list.length) return res.status(400).json({ error: 'Nothing to say.' });
    if (!client) { setupFailed(); return res.status(503).json({ error: 'Claude is not set up on the server.', setup: true }); }
    // The day comes from the app's own date, so the limit resets at the person's midnight.
    const day = (String(body.today || '').match(/\d{4}-\d{2}-\d{2}/) || [new Date().toISOString().slice(0, 10)])[0];
    let allowed;
    try { allowed = await allowTurn(db, req.user.id, day); } catch (err) { console.error('[chat] usage check failed'); setupFailed(); return res.status(503).json({ error: 'Deka cannot reach its records right now. Try again soon.', setup: true }); }
    if (!allowed.ok) return res.status(429).json({ error: allowed.why === 'month' ? 'That is all the chat for this month. Everything else works by hand.' : 'That is all the chat for today. Everything else works by hand until tomorrow.', limit: allowed.why });

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders?.();
    const send = (event, data) => { if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
    const ping = setInterval(() => { if (!res.writableEnded) res.write(': ping\n\n'); }, 15000);
    const abort = new AbortController();
    let left = false, timedOut = false;
    res.on('close', () => { if (!res.writableFinished) { left = true; abort.abort(); } });
    const deadline = setTimeout(() => { timedOut = true; abort.abort(); }, turnMs);
    const stats = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, calls: 0 };
    try {
      await runChat(client, body, send, { signal: abort.signal, log: msg => console.log(`[chat] ${msg}`), stats });
    } catch (err) {
      // The app's own connection closed before the reply was finished: nobody is left to tell.
      if (left) console.error('[chat] cut, the app disconnected');
      else {
        const category = classify(err, { timedOut });
        console.error(failureLine(category, err));
        send('error', { message: category === 'rate_limited' ? 'Deka is busy. Try again soon.' : 'Deka did not answer.', category, why: WHY[category] });
      }
    } finally {
      clearInterval(ping);
      clearTimeout(deadline);
      send('done', {});
      // The turn is counted before the response ends, so the next request always sees it.
      const kind = body.event && body.event.kind ? body.event.kind : 'chat';
      await db.recordUsage({ userId: req.user.id, day, kind, model: MODEL, ...stats, cost: costOf(MODEL, stats) }).catch(err => console.error('[chat] usage not saved', err.message));
      res.end();
    }
  });

  // Deleting the account: the files first, then the user, and every row goes with it.
  app.delete('/api/account', limiter({ windowMs: 10 * 60 * 1000, max: 5 }), async (req, res) => {
    if (!storage.ready) { setupFailed(); return res.status(503).json({ error: 'Deka is not set up for that yet.', setup: true }); }
    try {
      await storage.emptyFolder(req.user.id);
      await storage.deleteUser(req.user.id);
    } catch (err) {
      console.error('[account] delete failed', err.message);
      return res.status(502).json({ error: 'The account could not be deleted. Try again.' });
    }
    console.log(`[account] deleted ${req.user.id}`);
    res.json({ ok: true });
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

  const pub = path.join(__dirname, 'public');
  app.use(express.static(pub, {
    setHeaders(res, file) {
      if (file.endsWith('sw.js') || file.endsWith('.html')) res.set('Cache-Control', 'no-cache');
      else if (file.includes(`${path.sep}fonts${path.sep}`)) res.set('Cache-Control', 'public, max-age=31536000, immutable');
    },
  }));
  app.get('*', (req, res) => res.sendFile(path.join(pub, 'index.html'), err => {
    if (err && !res.headersSent) res.status(404).end();
  }));
  return app;
}

function defaultClient() {
  if (process.env.ANTHROPIC_API_KEY) return new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  if ((process.env.DEKA_MOCK || process.env.SPAN_MOCK) === '1' && !IS_PROD) {
    console.warn('DEKA_MOCK is on. Plans come from a local stand in, not Claude.');
    return require('./lib/mock');
  }
  console.warn('ANTHROPIC_API_KEY is not set. The app works by hand only.');
  return null;
}

const app = createApp({ client: defaultClient() });

if (require.main === module) {
  app.listen(PORT, () => console.log(`Deka on http://localhost:${PORT} using ${MODEL}`));
}

module.exports = app;
module.exports.createApp = createApp;
