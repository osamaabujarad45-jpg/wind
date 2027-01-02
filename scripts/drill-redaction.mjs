// Pure redaction, leak-detection, and monotonic timing helpers for persistence/drill runners.
const UUID_PATTERN = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const PHONE_PATTERN = '(?<![0-9a-fA-F])(?:\\+?(?:970|972)\\d{7,10}|05\\d{8})(?![0-9a-fA-F])';
const UUID_RE = new RegExp(`\\b${UUID_PATTERN}\\b`, 'gi');
const UUID_OR_PHONE_RE = new RegExp(`(\\b${UUID_PATTERN}\\b)|${PHONE_PATTERN}`, 'gi');

const LEAK_RULES = [
  { category: 'bearer_token', pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{4,}\b/gi, replacement: 'Bearer [REDACTED]' },
  {
    category: 'auth_header',
    pattern: /((?:["'])?\bAuthorization\b(?:["'])?\s*:\s*)(?:"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|[^\r\n,}]+)/gi,
    replacement: '$1"[REDACTED]"',
  },
  {
    category: 'cookie_header',
    pattern: /((?:["'])?\b(?:Set-)?Cookie\b(?:["'])?\s*:\s*)(?:"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|[^\r\n,}]+)/gi,
    replacement: '$1"[REDACTED]"',
  },
  {
    category: 'credentialed_url',
    pattern: /\b((?:postgres(?:ql)?|https?):\/\/[^/\s:@]+):([^/\s@]+)@/gi,
    replacement: '$1:[REDACTED]@',
  },
  {
    category: 'secret_field',
    pattern: /(["']?(?:access_token|refresh_token|password|password_hash|session_token|api_key|client_secret|secret|token)["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|[^\s,;}]+)/gi,
    replacement: '$1"[REDACTED]"',
  },
  {
    category: 'raw_phone',
    pattern: new RegExp(PHONE_PATTERN, 'g'),
    replacement: '[REDACTED_PHONE]',
  },
];

function applyRule(text, rule) {
  if (rule.category !== 'raw_phone') return text.replace(rule.pattern, rule.replacement);
  return text.replace(UUID_OR_PHONE_RE, (match, uuid) => (uuid ? match : rule.replacement));
}

/** Returns a copy of text with tokens, cookies, secrets, credentialed URLs, and raw phones masked. */
export function redactSensitiveText(input) {
  let text = String(input ?? '');
  for (const rule of LEAK_RULES) {
    text = applyRule(text, rule);
  }
  return text;
}

/** Returns leak category names found in text without echoing matched secret values. */
export function findSensitiveLeaks(input) {
  const text = String(input ?? '');
  const found = [];
  for (const rule of LEAK_RULES) {
    const candidate = rule.category === 'raw_phone' ? text.replace(UUID_RE, '') : text;
    const matcher = new RegExp(rule.pattern.source, rule.pattern.flags);
    if (matcher.test(candidate)) found.push(rule.category);
  }
  return found;
}

/** Throws if text contains any unredacted secret, credentialed URL, cookie, or raw phone. */
export function assertNoSensitiveLeaks(input, label) {
  const leaks = findSensitiveLeaks(input);
  if (leaks.length > 0) {
    throw new Error(`${label} leaked sensitive fields: ${leaks.join(', ')}`);
  }
}

/** Converts a process.hrtime.bigint() start timestamp to non-negative elapsed milliseconds. */
export function measureMs(startNs) {
  const diff = process.hrtime.bigint() - startNs;
  return Number(diff >= 0n ? diff / 1_000_000n : 0n);
}
