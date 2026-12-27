// Every way a chat turn can fail, through the real SDK against a stand in for the Anthropic API:
// the category sent to the app, the one line in the log, and never a value in either.
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const Anthropic = require('@anthropic-ai/sdk');
const { createApp } = require('../server');
const { WHY } = require('../lib/failure');
const { signJwt } = require('./fake-supabase');

const KEY = 'sk-ant-SECRET-never-shown';
const SECRET = 'a test secret for signing tokens, long enough';
const token = signJwt({ sub: '00000000-0000-4000-8000-000000000001', role: 'authenticated', aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 600 }, SECRET);
const days = Array.from({ length: 10 }, (_, i) => ({ day: i + 1, date: `2026-09-${20 + i}`, weekday: 'Monday' }));
const db = { turns: async () => ({ today: 0, month: 0 }), recordUsage: async () => {}, plan: async () => 'pro' };

let api, reply;
const servers = [];
const listen = s => new Promise(r => { servers.push(s); s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`)); });
test.before(async () => { api = await listen(http.createServer((req, res) => { req.resume(); req.on('end', () => reply(res)); })); });
test.after(() => { for (const s of servers) { s.closeAllConnections(); s.close(); } });

const fail = (status, type, message, details) => res => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify({ type: 'error', error: { type, message: `${message} ${KEY}`, ...(details ? { details } : {}) } })); };
const sse = (res, ev) => res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`);
const begin = res => {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  sse(res, { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'm', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
  sse(res, { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
  sse(res, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Runs first, then' } });
};

async function turn(play, { baseURL = api, turnMs, leave = false } = {}) {
  reply = play;
  const lines = [], was = console.error;
  console.error = (...a) => lines.push(a.join(' '));
  try {
    const client = new Anthropic({ apiKey: KEY, baseURL, maxRetries: 0 });
    const base = await listen(http.createServer(createApp({ client, db, ...(turnMs ? { turnMs } : {}), supabase: { url: 'http://127.0.0.1:1', anonKey: '', serviceKey: '', jwtSecret: SECRET } })));
    lines.length = 0;
    const ctrl = new AbortController();
    const r = await fetch(`${base}/api/chat`, { method: 'POST', signal: ctrl.signal, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ phase: 'planning', days, today: 'Monday 2026-09-21', message: 'hi' }) });
    if (leave) { await r.body.getReader().read(); ctrl.abort(); await new Promise(x => setTimeout(x, 300)); return { lines }; }
    const body = await r.text();
    assert.equal(r.status, 200, body);
    assert.ok(!body.includes(KEY) && !lines.join('\n').includes(KEY), 'no value anywhere');
    return { lines, body, error: JSON.parse((body.match(/event: error\ndata: (.*)/) || [])[1] || 'null') };
  } finally { console.error = was; }
}

const CASES = [
  ['an invalid key', fail(401, 'authentication_error', 'invalid x-api-key'), 'key_rejected', '401 authentication_error'],
  ['a key without permission', fail(403, 'permission_error', 'not allowed'), 'key_rejected', '403 permission_error'],
  ['no credits', fail(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.'), 'credits', '400 invalid_request_error'],
  ['a billing problem', fail(402, 'billing_error', 'billing'), 'credits', '402 billing_error'],
  ['a spend limit of their own', fail(400, 'invalid_request_error', 'You have reached your specified API usage limits.'), 'spend_limit', '400 invalid_request_error'],
  ['the monthly spend cap', fail(429, 'rate_limit_error', 'cap', { error_code: 'enforced_spend_limit_reached' }), 'spend_limit', '429 rate_limit_error'],
  ['a rate limit', fail(429, 'rate_limit_error', 'slow down'), 'rate_limited', '429 rate_limit_error'],
  ['overloaded', fail(529, 'overloaded_error', 'Overloaded'), 'overloaded', '529 overloaded_error'],
  ['no such model', fail(404, 'not_found_error', 'model: nope'), 'model_not_found', '404 not_found_error'],
  ['a request too large', fail(413, 'request_too_large', 'big'), 'too_large', '413 request_too_large'],
  ['a prompt too long', fail(400, 'invalid_request_error', 'prompt is too long: 1 tokens'), 'too_large', '400 invalid_request_error'],
  ['a timeout at Anthropic', fail(504, 'timeout_error', 'slow'), 'timed_out', '504 timeout_error'],
  ['a server error', fail(500, 'api_error', 'oops'), 'other', '500 api_error'],
  ['another bad request', fail(400, 'invalid_request_error', 'messages: wrong'), 'other', '400 invalid_request_error'],
];
for (const [name, play, category, rest] of CASES) test(`${name}: ${category}, one line in the log`, async () => {
  const { error, lines } = await turn(play);
  assert.deepEqual(error, { message: category === 'rate_limited' ? 'Deka is busy. Try again soon.' : 'Deka did not answer.', category, why: WHY[category] });
  assert.deepEqual(lines, [`[chat] ${category} ${rest}`]);
});

test('overloaded partway through a reply: the words went out first, then the category', async () => {
  const { body, error, lines } = await turn(res => { begin(res); sse(res, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }); res.end(); });
  assert.match(body, /Runs first/);
  assert.equal(error.category, 'overloaded');
  assert.deepEqual(lines, ['[chat] overloaded overloaded_error']);
});

test('a stream that breaks or quietly ends before finishing is cut', async () => {
  for (const end of [res => setTimeout(() => res.destroy(), 50), res => res.end()]) {
    const { body, error, lines } = await turn(res => { begin(res); end(res); });
    assert.match(body, /Runs first/);
    assert.equal(error.category, 'cut');
    assert.deepEqual(lines, ['[chat] cut']);
  }
});

test('a turn past its time stops itself and says it timed out', async () => {
  const { error, lines } = await turn(begin, { turnMs: 200 });
  assert.equal(error.category, 'timed_out');
  assert.deepEqual(lines, ['[chat] timed_out']);
});

test('the API out of reach', async () => {
  const { error, lines } = await turn(() => {}, { baseURL: 'http://127.0.0.1:1' });
  assert.equal(error.category, 'unreachable');
  assert.deepEqual(lines, ['[chat] unreachable']);
});

test('the app leaving mid reply is one line too', async () => {
  const { lines } = await turn(begin, { leave: true });
  assert.deepEqual(lines, ['[chat] cut, the app disconnected']);
});
