// Why a chat turn failed, as one category name with a plain sentence for the app's Details. The log
// gets the name, the status and the error type. The raw message is read here only to tell a few
// 400s apart; it is never logged or sent, since it can carry values.

const Anthropic = require('@anthropic-ai/sdk');

const WHY = {
  key_rejected: 'The Anthropic key on the server was rejected.',
  credits: 'Your Anthropic credits ran out.',
  spend_limit: 'Your Anthropic spend limit was reached.',
  rate_limited: 'Too many requests at once. Wait a minute and try again.',
  overloaded: 'Claude is overloaded right now. Try again in a few minutes.',
  model_not_found: 'The Claude model set on the server was not found.',
  too_large: 'The message and its files were too large for Claude.',
  timed_out: 'The reply took too long and timed out.',
  cut: 'The connection dropped mid reply. Try again on a different network.',
  unreachable: 'The server could not reach Claude. Try again soon.',
  other: 'Something went wrong on the server. Try again soon.',
};

const BY_STATUS = { 401: 'key_rejected', 402: 'credits', 403: 'key_rejected', 404: 'model_not_found', 408: 'timed_out', 413: 'too_large', 429: 'rate_limited', 504: 'timed_out', 529: 'overloaded' };
const BY_TYPE = {
  authentication_error: 'key_rejected', permission_error: 'key_rejected', billing_error: 'credits', not_found_error: 'model_not_found',
  request_too_large: 'too_large', rate_limit_error: 'rate_limited', timeout_error: 'timed_out', overloaded_error: 'overloaded',
};

// A stream that stopped before Claude finished: thrown by runChat when no stop reason ever came.
class CutError extends Error {
  constructor() { super('The stream ended early.'); this.cut = true; }
}

// An error inside a stream has no status, only the type in its body, so both are read.
const typeOf = err => (err && ((err.error && err.error.error && err.error.error.type) || err.type)) || '';
const codeOf = err => (err && err.error && err.error.error && err.error.error.details && err.error.error.details.error_code) || '';

function classify(err, { timedOut = false } = {}) {
  if (timedOut || err instanceof Anthropic.APIConnectionTimeoutError) return 'timed_out';
  if (!err) return 'other';
  if (err.cut) return 'cut';
  if (codeOf(err) === 'enforced_spend_limit_reached') return 'spend_limit';
  const type = typeOf(err), text = String(err.message || '');
  // Low credits, a spend limit set in the Console and an overlong prompt can all arrive as a plain
  // 400 with no code of their own, so the words are the only way to tell them apart.
  if (err.status === 400 || type === 'invalid_request_error') {
    if (/credit balance/i.test(text)) return 'credits';
    if (/usage limits|spend(ing)? limit/i.test(text)) return 'spend_limit';
    if (/prompt is too long|too large|exceeds? .*(context|maximum)/i.test(text)) return 'too_large';
  }
  if (BY_TYPE[type]) return BY_TYPE[type];
  if (BY_STATUS[err.status]) return BY_STATUS[err.status];
  if (err instanceof Anthropic.APIConnectionError) return 'unreachable';
  // The SDK wraps a socket that died mid stream in a plain AnthropicError with no status or type.
  if (err instanceof Anthropic.AnthropicError && !(err instanceof Anthropic.APIError)) return 'cut';
  return 'other';
}

// One line for the log. Only a number and a known type word can follow the category.
function failureLine(category, err) {
  const status = err && Number.isInteger(err.status) ? ` ${err.status}` : '';
  const type = /^[a-z_]{1,40}$/.test(typeOf(err)) ? ` ${typeOf(err)}` : '';
  return `[chat] ${category}${status}${type}`;
}

module.exports = { classify, failureLine, CutError, WHY };
