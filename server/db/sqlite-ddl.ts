const quoteChars = new Set(["'", '"', '`', '[']);
const tableConstraintStart = /^(CONSTRAINT|PRIMARY|UNIQUE|CHECK|FOREIGN)\b/i;

type ScanState = { sql: string; pos: number; depth: number; start: number; clauses: string[] };
export type TableDdl = { clauses: Map<string, string>; tableConstraints: string[] };

function isEscapedQuote(state: ScanState, close: string) {
  if (close === ']') return false;
  return state.sql[state.pos + 1] === close;
}

function skipQuoted(state: ScanState) {
  const open = state.sql[state.pos];
  const close = open === '[' ? ']' : open;
  state.pos++;
  while (state.pos < state.sql.length) {
    if (state.sql[state.pos] !== close) { state.pos++; continue; }
    if (isEscapedQuote(state, close)) { state.pos += 2; continue; }
    state.pos++;
    return;
  }
  throw new Error('Cannot safely rebuild merchants table: unterminated quote in schema DDL');
}

function unquoteIdent(raw: { text: string }) {
  const { text } = raw;
  if (text[0] === '"') return text.slice(1, -1).replaceAll('""', '"');
  if (text[0] === '`') return text.slice(1, -1).replaceAll('``', '`');
  if (text[0] === '[') return text.slice(1, -1);
  return text;
}

function pushClause(state: ScanState) {
  const part = state.sql.slice(state.start, state.pos).trim();
  if (part) state.clauses.push(part);
  state.start = state.pos + 1;
}

function handleParenClose(state: ScanState) {
  if (state.depth === 0) { pushClause(state); return true; }
  state.depth--;
  return false;
}

function skipLineComment(state: ScanState) {
  const end = state.sql.indexOf('\n', state.pos + 2);
  state.pos = end < 0 ? state.sql.length : end + 1;
}

function skipBlockComment(state: ScanState) {
  const end = state.sql.indexOf('*/', state.pos + 2);
  if (end < 0) throw new Error('Cannot safely rebuild merchants table: unterminated comment in schema DDL');
  state.pos = end + 2;
}

function skipCommentAt(state: ScanState) {
  if (state.sql.startsWith('--', state.pos)) { skipLineComment(state); return true; }
  if (state.sql.startsWith('/*', state.pos)) { skipBlockComment(state); return true; }
  return false;
}

function skipNonCode(state: ScanState) {
  if (skipCommentAt(state)) return true;
  if (quoteChars.has(state.sql[state.pos])) { skipQuoted(state); return true; }
  return false;
}

function stripLeadingTrivia(text: string) {
  const state: ScanState = { sql: text, pos: 0, depth: 0, start: 0, clauses: [] };
  while (state.pos < text.length) {
    if (/\s/.test(text[state.pos])) { state.pos++; continue; }
    if (!skipCommentAt(state)) break;
  }
  return text.slice(state.pos);
}

function stepClause(state: ScanState) {
  if (skipNonCode(state)) return false;
  const ch = state.sql[state.pos];
  if (ch === '(') { state.depth++; state.pos++; return false; }
  if (ch === ')') {
    const done = handleParenClose(state);
    state.pos++;
    return done;
  }
  if (ch === ',' && state.depth === 0) pushClause(state);
  state.pos++;
  return false;
}

function findColumnListOpen(sql: string) {
  const state: ScanState = { sql, pos: 0, depth: 0, start: 0, clauses: [] };
  while (state.pos < sql.length) {
    if (skipNonCode(state)) continue;
    if (sql[state.pos] === '(') return state.pos;
    state.pos++;
  }
  throw new Error('Cannot safely rebuild merchants table: missing column list in DDL');
}

function splitTableClauses(source: { sql: string }) {
  const open = findColumnListOpen(source.sql);
  const state: ScanState = { sql: source.sql, pos: open + 1, depth: 0, start: open + 1, clauses: [] };
  while (state.pos < state.sql.length) {
    if (stepClause(state)) return state.clauses;
  }
  throw new Error('Cannot safely rebuild merchants table: unterminated column list in DDL');
}

function identEnd(text: string) {
  if (!quoteChars.has(text[0])) return /^[^\s,(]+/.exec(text)?.[0].length ?? 0;
  const state: ScanState = { sql: text, pos: 0, depth: 0, start: 0, clauses: [] };
  skipQuoted(state);
  return state.pos;
}

function parseColumnClause(entry: { raw: string }) {
  if (tableConstraintStart.test(entry.raw)) return null;
  const end = identEnd(entry.raw);
  if (!end) return null;
  return { name: unquoteIdent({ text: entry.raw.slice(0, end) }), definition: entry.raw.slice(end).trim() };
}

function requireDdlSql(row: Record<string, unknown> | undefined) {
  const sql = row?.sql;
  if (typeof sql !== 'string' || !sql.trim()) {
    throw new Error('Cannot safely rebuild merchants table: missing schema DDL');
  }
  return sql;
}

function recordClause(raw: string, ddl: TableDdl) {
  const body = stripLeadingTrivia(raw);
  if (!body) return;
  const parsed = parseColumnClause({ raw: body });
  if (!parsed) ddl.tableConstraints.push(body);
  else ddl.clauses.set(parsed.name.toLowerCase(), parsed.definition);
}

export function parseSqliteTableDdl(row: Record<string, unknown> | undefined): TableDdl {
  const ddl: TableDdl = { clauses: new Map(), tableConstraints: [] };
  for (const raw of splitTableClauses({ sql: requireDdlSql(row) })) recordClause(raw, ddl);
  return ddl;
}
