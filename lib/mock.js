// Dev only (DEKA_MOCK=1): a stand in for Claude so the chat can be worked on without a key.
// It streams replies word by word and calls the same tools, with simple rules:
// counts like "six runs" become goals, "plan" gets a schedule, check ins log the day,
// and the Day 10 review drafts the next deka. It is not a planner.

const { ICONS } = require('./icons');

const DELAY = Number(process.env.MOCK_DELAY ?? 25);
const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, once: 1, twice: 2 };
const KINDS = [
  [/date/, 'date_night', 'Date night', 'see', 'evening', 'date'],
  [/mom|mum|mother/, 'see_mom', 'See mom', 'see', '', 'family'],
  [/run/, 'run', 'Run', 'do', '', 'run'],
  [/gym|lift/, 'gym', 'Gym', 'do', '', 'gym'],
  [/music/, 'music', 'Make music', 'do', 'night', 'music'],
  [/rentletter/, 'rentletter', 'Rentletter', 'do', 'night', 'laptop'],
  [/sober|no drinking/, 'sober', 'Sober night', 'abstain', '', 'moon'],
  [/book|read/, 'read', 'Read', 'do', '', 'book'],
];
// The icon's usual category and planning tags, as Claude would set them.
const identity = icon => {
  const [, category, energy, social, fun, time, weekend] = ICONS[icon];
  return { icon, category, energy, social, fun, time_of_day: time, weekend };
};
const KEEP = { icon: 'unchanged', category: 'unchanged', energy: 'unchanged', social: 'unchanged', fun: 'unchanged', time_of_day: 'unchanged', weekend: 'unchanged' };

function goalsFrom(text) {
  const out = [];
  for (const part of text.toLowerCase().split(/,|\band\b|\n/)) {
    const kind = KINDS.find(k => k[0].test(part));
    if (!kind || out.some(g => g.id === kind[1])) continue;
    const m = part.match(/\b(\d|one|two|three|four|five|six|seven|eight|nine|once|twice)\b/);
    const n = kind[1] === 'read' ? 5 : m ? (WORDS[m[1]] || Number(m[1])) : 1;
    out.push({ id: kind[1], name: kind[2], type: kind[3], tag: kind[4], target: Math.min(9, n), ...identity(kind[5]) });
  }
  return out;
}

// Spreads every goal's remaining sessions over the open days, lightest days first.
function schedule(ctx, goals, { avoid = [] } = {}) {
  const from = ctx.phase === 'live' && ctx.current_day ? ctx.current_day : 1;
  const locked = (ctx.schedule || []).filter(o => o.status === 'done' || o.status === 'missed');
  const load = new Map();
  const occ = [];
  goals.forEach((g, gi) => {
    const done = locked.filter(o => o.goal_id === g.id && o.status === 'done').length;
    let need = Math.max(0, g.target - done);
    const blocked = new Set(locked.filter(o => o.goal_id === g.id).map(o => o.day));
    const open = [];
    for (let d = from; d <= 9; d++) if (!blocked.has(d) && !avoid.includes(d)) open.push(d);
    need = Math.min(need, open.length);
    const picks = new Set();
    for (let i = 0; i < need; i++) {
      let d = open[(Math.floor((i + .5) * open.length / need) + gi) % open.length];
      if (picks.has(d)) d = open.filter(x => !picks.has(x)).sort((a, b) => (load.get(a) || 0) - (load.get(b) || 0))[0];
      picks.add(d);
      load.set(d, (load.get(d) || 0) + 1);
      occ.push({ goal_id: g.id, day: d, detail: g.id === 'read' ? `${(i + 1) * 30} pages` : '' });
    }
    if (need < Math.max(0, g.target - done)) g.target = done + need;
  });
  return occ;
}

function tool(name, input) { return { type: 'tool_use', id: `mock_${name}_${Math.random().toString(36).slice(2, 8)}`, name, input }; }

function plan(params) {
  const last = params.messages[params.messages.length - 1];
  const files = Array.isArray(last.content) ? last.content.filter(b => b.type === 'image' || b.type === 'document') : [];
  // The server's trim check: trim the biggest goals it just saved, or say it again without the offer.
  const check = Array.isArray(last.content) && last.content.find(b => b.type === 'text' && /^Check: /.test(b.text));
  if (check) {
    const prev = params.messages[params.messages.length - 2].content;
    if (/^Check: these goals/.test(check.text)) {
      const saved = prev.filter(b => b.type === 'tool_use' && b.name === 'update_goals').flatMap(b => b.input.changes).filter(c => c.op === 'add' && c.target >= 3 && c.target < 9);
      return { text: '', tools: [tool('suggest_trim', { trims: saved.map(c => ({ goal_id: c.id, requested: c.target, suggested: Math.ceil(c.target * 0.65) })), reason: 'too full for nine days' })] };
    }
    const said = prev.filter(b => b.type === 'text').map(b => b.text).join(' ');
    return { text: said.split(/(?<=[.!?])\s+/).filter(x => !/trim|lighter|cut back|too much/i.test(x)).join(' '), tools: [] };
  }
  if (Array.isArray(last.content) && last.content.some(b => b.type === 'tool_result')) {
    const prev = params.messages[params.messages.length - 2].content;
    const proposed = prev.some(b => b.type === 'tool_use' && b.name === 'propose_schedule');
    return { text: proposed ? 'Confirm when it looks right.' : '', tools: [] };
  }
  const body = Array.isArray(last.content) ? last.content.filter(b => b.type === 'text').map(b => b.text).join('\n\n') : last.content;
  const ctx = JSON.parse((body.match(/<deka>\n([\s\S]*?)\n<\/deka>/) || [])[1] || '{}');
  const said = ((body.match(/Person: ([\s\S]*)$/) || [])[1] || '').trim();
  const lower = said.toLowerCase();
  const tools = [];
  const summary = ctx.older_messages_to_summarize ? [tool('save_summary', { summary: 'Earlier: goals set, plan confirmed. Mock summary.' })] : [];

  if (/Event: early review/.test(body)) {
    const ended = ctx.deka_that_ended || { goals: [] };
    const parts = ended.goals.map(g => `${g.name.toLowerCase()} ${g.done} of ${g.planned}`);
    return { text: `So far: ${parts.join(', ')}. Mornings held better than evenings. Mock read, not Claude.`, tools: [] };
  }
  if (/Event: new deka/.test(body)) {
    const goals = (ctx.goals || []).map(g => ({ ...g }));
    return { text: 'Here is a plan for the new deka.', tools: [tool('propose_schedule', { occurrences: schedule({ ...ctx, phase: 'planning', schedule: [] }, goals), summary: `${goals.length} goals, spread out` })] };
  }
  if (/Event: review/.test(body)) {
    const ended = ctx.deka_that_ended || { goals: [] };
    const goals = ended.goals.map(g => ({ ...g }));
    tools.push(tool('update_goals', { changes: goals.map(g => ({ op: 'add', id: g.id, name: g.name, type: g.type, tag: g.tag || '', target: g.target, ...identity(ICONS[g.icon] ? g.icon : 'target') })) }));
    const occ = schedule({ ...ctx, phase: 'planning', schedule: [] }, goals);
    tools.push(tool('propose_schedule', { occurrences: occ, summary: `${goals.length} goals, spread out` }));
    return { text: 'Runs held. Nights slipped late in the deka. Mock read, not Claude. Here is a draft for the next one. Does it look right?', tools: [...summary, ...tools] };
  }

  const checkin = body.match(/Event: check in for (.*)\. Their answer follows\./);
  if (checkin) {
    const days = [...checkin[1].matchAll(/day (\d+)/g)].map(m => Number(m[1]));
    const followup = /answers the question in your last reply/.test(body);
    const sched = (ctx.schedule || []).map(o => ({ ...o }));
    // Only what they mention is logged; the rest is asked about once.
    const all = /missed everything|nothing|all done|everything/.test(lower);
    const words = g => g.name.toLowerCase().split(' ').filter(w => !['night', 'make', 'see', 'with', 'the'].includes(w));
    const unsure = [];
    for (const day of days) {
      const entries = [];
      for (const o of sched.filter(o => o.day === day && o.status === 'planned')) {
        const g = ctx.goals.find(x => x.id === o.goal_id) || { name: o.goal_id };
        if (!all && !words(g).some(w => lower.includes(w))) { unsure.push(g.name.toLowerCase()); continue; }
        const missed = new RegExp(`(missed|skipped|no)\\s+(the\\s+)?(${words(g).join('|')})`).test(lower) || /missed everything|nothing/.test(lower);
        o.status = missed ? 'missed' : 'done';
        entries.push({ goal_id: o.goal_id, status: o.status });
      }
      if (entries.length) tools.push(tool('log_day', { day, entries }));
    }
    if (unsure.length && !followup) return { text: `Logged it. Did the ${unsure.join(' and the ')} happen?`, tools: [...summary, ...tools] };
    const occ = schedule({ ...ctx, schedule: sched }, ctx.goals.map(g => ({ ...g })));
    tools.push(tool('propose_schedule', { occurrences: occ, summary: 'The rest moved onto the days ahead' }));
    return { text: 'Thanks. Logged it. Here is the rest of the deka.', tools: [...summary, ...tools] };
  }

  // Files: the mock cannot read them, so it says what arrived.
  if (files.length && !said) {
    const n = files.filter(b => b.type === 'image').length, docs = files.length - n;
    return { text: `Got ${[n ? `${n} ${n === 1 ? 'photo' : 'photos'}` : '', docs ? `${docs} ${docs === 1 ? 'PDF' : 'PDFs'}` : ''].filter(Boolean).join(' and ')}. Mock read, not Claude.`, tools: summary };
  }

  const found = goalsFrom(said);
  if (found.length) {
    const existing = new Set((ctx.goals || []).map(g => g.id));
    const changes = found.map(g => existing.has(g.id)
      ? { op: 'edit', id: g.id, name: '', type: 'unchanged', tag: '', target: g.target, ...KEEP }
      : { op: 'add', ...g });
    tools.push(tool('update_goals', { changes }));
    // Too much for nine days: suggest a third off the biggest goals, the way Claude would.
    const total = found.reduce((n, g) => n + g.target, 0) + (ctx.goals || []).filter(g => !found.some(f => f.id === g.id)).reduce((n, g) => n + g.target, 0);
    const big = found.filter(g => g.target >= 5);
    if (total > 30 && big.length) {
      tools.push(tool('suggest_trim', { trims: big.map(g => ({ goal_id: g.id, requested: g.target, suggested: Math.ceil(g.target * 0.65) })), reason: 'too full for nine days' }));
      return { text: 'Too full for nine days. Here is a lighter version.', tools: [...summary, ...tools] };
    }
    const names = found.map(g => `${g.name.toLowerCase()} ${g.target}`).join(', ');
    const ask = found.some(g => g.id === 'read') ? ' How many pages are left?' : ' Anything else, or shall I plan it?';
    return { text: `Got it: ${names}.${ask}`, tools: [...summary, ...tools] };
  }

  // An open trim answered in words: the same choice as the buttons, then a plan.
  const accept = /sounds good|do that|go with (it|that)|use it|fine by me/.test(lower), decline = /keep my (numbers|counts)|keep mine|no trim/.test(lower);
  if (ctx.open_trim && (accept || decline)) {
    const choice = decline ? 'keep' : 'use';
    tools.push(tool('resolve_trim', { choice }));
    const goals = ctx.goals.map(g => { const t = choice === 'use' && ctx.open_trim.trims.find(x => x.goal_id === g.id); return t ? { ...g, target: t.suggested } : { ...g }; });
    tools.push(tool('propose_schedule', { occurrences: schedule(ctx, goals), summary: choice === 'use' ? 'The lighter plan' : 'Your numbers, squeezed in' }));
    return { text: choice === 'use' ? 'Here is the lighter plan.' : 'Here are your numbers. The evenings get tight.', tools: [...summary, ...tools] };
  }

  if ((ctx.goals || []).length && /plan|schedule|lay|spread|go ahead|yes|free|move|tweak|sure|suggestion|keep mine/.test(lower)) {
    const avoid = [...lower.matchAll(/day (\d) free/g)].map(m => Number(m[1]));
    // A day kept free is a rule: it goes in the brief.
    if (avoid.length) tools.push(tool('update_brief', { rules: avoid.map(d => `Day ${d} free`), questions: [] }));
    const goals = ctx.goals.map(g => ({ ...g }));
    const occ = schedule(ctx, goals, { avoid });
    const edits = goals.filter(g => g.target !== ctx.goals.find(x => x.id === g.id).target);
    if (edits.length) tools.push(tool('update_goals', { changes: edits.map(g => ({ op: 'edit', id: g.id, name: '', type: 'unchanged', tag: '', target: g.target, ...KEEP })) }));
    const total = goals.reduce((n, g) => n + g.target, 0);
    tools.push(tool('propose_schedule', { occurrences: occ, summary: avoid.length ? `Day ${avoid.join(' and ')} free, ${total} sessions` : `${total} sessions, spread out` }));
    return { text: total > 30 ? 'This is a lot for nine days. Here it is anyway; trim if it feels heavy.' : 'Here is a plan.', tools: [...summary, ...tools] };
  }

  return { text: 'Tell me what you want from these ten days. As much as you like.', tools: summary };
}

function stream(params) {
  const reply = plan(params);
  const on = {};
  const emit = (event, ...a) => { if (on[event]) on[event](...a); };
  const wait = ms => (ms ? new Promise(r => setTimeout(r, ms)) : null);
  let aborted = false;
  return {
    on(event, cb) { on[event] = cb; return this; },
    abort() { aborted = true; },
    async finalMessage() {
      // The same order as Claude: thinking, the words, then each call written piece by piece.
      emit('streamEvent', { type: 'content_block_start', content_block: { type: 'thinking' } });
      await wait(module.exports.pace.think);
      emit('streamEvent', { type: 'content_block_stop' });
      const words = reply.text.split(/(?<= )/);
      for (const w of words) {
        if (aborted) break;
        if (DELAY) await new Promise(r => setTimeout(r, DELAY));
        emit('text', w);
      }
      for (const t of reply.tools) {
        if (aborted) break;
        emit('streamEvent', { type: 'content_block_start', content_block: { type: 'tool_use', name: t.name } });
        const list = t.name === 'update_goals' ? t.input.changes : [];
        for (let i = 1; i <= list.length; i++) { await wait(module.exports.pace.row); emit('inputJson', '', { changes: list.slice(0, i) }); }
        await wait(module.exports.pace.tool);
        emit('streamEvent', { type: 'content_block_stop' });
      }
      const content = [];
      if (reply.text) content.push({ type: 'text', text: reply.text });
      content.push(...reply.tools);
      return { stop_reason: reply.tools.length ? 'tool_use' : 'end_turn', content };
    },
  };
}

// How long the parts Claude takes its time over last, in ms. A test that watches them sets its own.
module.exports = { messages: { stream }, pace: { think: DELAY * 4, row: DELAY, tool: DELAY * 2 } };
