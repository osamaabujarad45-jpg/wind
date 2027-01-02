import { AsyncLocalStorage } from 'node:async_hooks';
import type { DatabaseSync, SQLInputValue, StatementSync } from 'node:sqlite';
import { Pool, types, type PoolClient, type PoolConfig } from 'pg';
import { logServerError, type ErrorCategory } from '../domain/diagnostics.ts';

export type Row = Record<string, any>;
export type WriteResult = { changes: number | bigint; lastInsertRowid: number | bigint };
type Effect = () => void | Promise<void>;
type Owner = { envelope?: boolean; savepoints?: { name: string; effects: number; rollbackEffects: number }[]; rollbackOnly?: { error: unknown }; client?: PoolClient; clientFailure?: Error; clientError?: (error: Error) => void; release?: () => void; active: boolean; closed: boolean; pending: Effect[]; rollbackEffects: Effect[]; committed: Effect[]; memo: Map<string, Promise<unknown>>; guard?: () => Promise<void> };
export type PersistenceOptions = {
  sqlite?: DatabaseSync; connectionString?: string; pool?: PoolConfig;
  poolSize?: number; acquireTimeoutMs?: number; statementTimeoutMs?: number; lockTimeoutMs?: number;
};

// Preserve the installed API's numeric IDs/timestamps, and reject unsafe integer conversion.
const integer = (value: string) => {
  const number = Number(value);
  if (!Number.isSafeInteger(number)) throw new RangeError('Database integer exceeds the API safe-integer range');
  return number;
};
const numeric = (value: string) => {
  const number = Number(value);
  if (!Number.isFinite(number) || Math.abs(number) > Number.MAX_SAFE_INTEGER ||
    (/^[+-]?\d+$/.test(value) && BigInt(value) !== BigInt(number)))
    throw new RangeError('Database numeric exceeds the API safe-number range');
  return number;
};
const pgTypes = { getTypeParser: (oid: number, format?: 'text' | 'binary') =>
  oid === 20 && format !== 'binary' ? integer : oid === 1700 && format !== 'binary' ? numeric : types.getTypeParser(oid, format) };

const PG_SQL_CACHE_LIMIT = 512;
const pgSqlCache = new Map<string, string>();
const SQLITE_STMT_CACHE_LIMIT = 256;
// Owner-money stats also depend on append-only shop ledger rows. Keep those writes in the
// exact-epoch cache invalidation domain so a ledger reversal is visible on the next poll.
const ORDER_STATS_TABLE_RE = /\b(?:orders|security_events|shop_ledger)\b/i;
const SQL_WRITE_RE = /^\s*(?:INSERT|UPDATE|DELETE|REPLACE|WITH)\b/i;

/** Convert positional SQLite placeholders; quoted text, identifiers and comments stay literal. */
export function postgresSql(sql: string) {
  const cached = pgSqlCache.get(sql);
  if (cached !== undefined) {
    pgSqlCache.delete(sql);
    pgSqlCache.set(sql, cached);
    return cached;
  }
  const source = sql;
  let index = 0;
  sql = sql.replace(/\$(\w*)\$[\s\S]*?\$\1\$|'(?:''|[^'])*'|"(?:""|[^"])*"|--[^\n]*|\/\*[\s\S]*?\*\/|\?/g,
    token => token === '?' ? `$${++index}` : token);
  // Deliberately bounded adaptations for the inventoried legacy statements, not a general SQL parser.
  const translated = sql.replace(/([\w.]+)\s*=\s*(\$\d+)\s+COLLATE NOCASE\b/gi, 'lower($1) = lower($2)')
    .replace(/\bIS\s+NOT\s+(\$\d+)/gi, 'IS DISTINCT FROM $1')
    .replace(/\bIS\s+(\$\d+)/gi, 'IS NOT DISTINCT FROM $1')
    .replace(/(\$\d+)\s+IS NULL/gi, '$1::text IS NULL')
    .replace(/\bMIN\((discount|ends_at),/gi, 'LEAST($1,')
    .replace(/\bAS\s+([a-z_]+[A-Z]\w*)\b/g, 'AS "$1"')
    .replace(/([\w.]|\))\s+([a-z_]+[A-Z]\w*)\b(?=\s*(?:,|FROM\b))/g, '$1 "$2"');
  if (pgSqlCache.size >= PG_SQL_CACHE_LIMIT) {
    const oldest = pgSqlCache.keys().next().value;
    if (oldest !== undefined) pgSqlCache.delete(oldest);
  }
  pgSqlCache.set(source, translated);
  return translated;
}

export class Persistence {
  readonly backend: 'sqlite' | 'postgres';
  readonly pool?: Pool;
  private readonly sqlite?: DatabaseSync;
  private readonly sqliteStatements = new Map<string, StatementSync>();
  private readonly owners = new AsyncLocalStorage<Owner | undefined>();
  private sqliteLocked = false;
  private readonly sqliteWaiters: (() => void)[] = [];
  private sqliteFailure?: Error;
  private readonly acquireTimeout: number;
  private _nonOrderChanges = 0;

  /** SQLite rows modified on this connection excluding known non-order/non-security_events writes through Persistence. */
  sqliteOrderStatsVersion(): number {
    if (!this.sqlite) return 0;
    return this.sqliteTotalChanges() - this._nonOrderChanges;
  }

  private sqliteTotalChanges(): number {
    return Number((this.prepareSqlite('SELECT total_changes() AS tc').get() as Row).tc);
  }

  private drainSqliteWaiters() {
    while (this.sqliteWaiters.length) {
      const next = this.sqliteWaiters.shift()!;
      if (this.sqliteFailure) { next(); continue; }
      next();
      return;
    }
    this.sqliteLocked = false;
  }

  private prepareSqlite(sql: string): StatementSync {
    const cached = this.sqliteStatements.get(sql);
    if (cached) {
      this.sqliteStatements.delete(sql);
      this.sqliteStatements.set(sql, cached);
      return cached;
    }
    const stmt = this.sqlite!.prepare(sql);
    if (this.sqliteStatements.size >= SQLITE_STMT_CACHE_LIMIT) {
      const oldest = this.sqliteStatements.keys().next().value;
      if (oldest !== undefined) this.sqliteStatements.delete(oldest);
    }
    this.sqliteStatements.set(sql, stmt);
    return stmt;
  }

  constructor(options: PersistenceOptions) {
    for (const value of [options.poolSize, options.acquireTimeoutMs, options.statementTimeoutMs, options.lockTimeoutMs])
      if (value !== undefined && (!Number.isSafeInteger(value) || value < 1)) throw new Error('Database bounds must be positive safe integers');
    // ponytail: a slow Windows test host (each PG connection is a new process, scanned by Defender) can need more than
    // the 1 s connect budget. Only the test-PC gate runner sets this; production ignores it and keeps the backend default.
    // SQLite serializes requests in-process via sqliteLock, so give bursts up to 5 s before surfacing 503.
    const testBudget = process.env.NODE_ENV === 'production' ? NaN : Number(process.env.WIND_TEST_DB_ACQUIRE_MS ?? '');
    this.sqlite = options.sqlite;
    this.backend = options.connectionString ? 'postgres' : 'sqlite';
    const defaultAcquire = this.backend === 'sqlite' ? 5_000 : 1_000;
    this.acquireTimeout = options.acquireTimeoutMs ?? (Number.isSafeInteger(testBudget) && testBudget >= 1 ? Math.min(testBudget, 60_000) : defaultAcquire);
    if (this.backend === 'sqlite' && !this.sqlite) throw new Error('SQLite connection required');
    if (options.connectionString) {
      this.pool = new Pool({ ...options.pool, connectionString: options.connectionString,
        max: options.poolSize ?? 8, connectionTimeoutMillis: this.acquireTimeout,
        idleTimeoutMillis: 30_000, statement_timeout: options.statementTimeoutMs ?? 5_000,
        lock_timeout: options.lockTimeoutMs ?? 500, idle_in_transaction_session_timeout: 10_000,
        types: pgTypes });
      // Idle connection failures are reported without crashing the process; pg removes the client.
      this.pool.on('error', error => logServerError('postgres_idle_connection_failed', error));
    }
  }

  get inTransaction() { return this.owner()?.active ?? false; }
  detached<T>(work: () => Promise<T>) { return this.owners.run(undefined, () => this.scope(work)); }
  /** Runs `check` first in every transaction this request scope opens (not in its savepoints). A throw rolls it back. */
  guardTransactions(check: () => Promise<void>) {
    const owner = this.owner();
    if (!owner || owner.active) throw new Error('A transaction guard is set in a request scope, before its first transaction');
    owner.guard = check;
  }
  /** The guarded write has committed: what follows reads its result, or records money a provider already moved. */
  clearTransactionGuard() { const owner = this.owner(); if (owner) owner.guard = undefined; }
  private owner() {
    const owner = this.owners.getStore();
    if (owner?.closed) throw new Error('Database request scope already closed');
    return owner;
  }

  /** A request/cron/CLI unit owns its connection, transaction and notifications through every await. */
  async scope<T>(work: () => Promise<T>): Promise<T> {
    if (this.owner()) return work();
    const owner: Owner = { active: false, closed: false, pending: [], rollbackEffects: [], committed: [], memo: new Map() };
    return this.owners.run(owner, async () => {
      try { return await work(); }
      finally {
        try { await this.rollbackQuietly(owner); }
        finally {
          try { await this.flushEffects(); }
          finally { owner.closed = true; }
        }
      }
    });
  }

  /** Read reuse belongs only to this request. Writes and every transaction boundary invalidate it. */
  memo<T>(key: string, read: () => Promise<T>): Promise<T> {
    const owner = this.owner();
    if (!owner) return read();
    let value = owner.memo.get(key) as Promise<T> | undefined;
    if (!value) {
      value = read(); owner.memo.set(key, value);
      const pending = value;
      void value.catch(() => { if (owner.memo.get(key) === pending) owner.memo.delete(key); });
    }
    return value;
  }

  get inEnvelope(): boolean { return Boolean(this.owner()?.envelope); }

  defer(effect: Effect) {
    const owner = this.owner();
    if (!owner) throw new Error('Effects require an owned request scope');
    (owner.active ? owner.pending : owner.committed).push(effect);
  }
  onRollback(effect: Effect) {
    const owner = this.owner();
    if (!owner) throw new Error('Effects require an owned request scope');
    if (owner.active) owner.rollbackEffects.push(effect);
  }
  private async runEffects(effects: Effect[], kind: ErrorCategory) {
    for (const effect of effects) {
      try { await effect(); } catch (error) { logServerError(kind, error); }
    }
  }
  async flushEffects() {
    const owner = this.owner();
    if (!owner) return;
    await this.runEffects(owner.committed.splice(0), 'committed_effect_failed');
  }

  private async sqliteLock() {
    if (!this.sqliteLocked) {
      if (this.sqliteFailure) throw this.sqliteFailure;
      this.sqliteLocked = true;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        this.drainSqliteWaiters();
      };
    }
    return new Promise<() => void>((resolve, reject) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const grant = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (this.sqliteFailure) {
          reject(this.sqliteFailure);
          return;
        }
        let released = false;
        resolve(() => {
          if (released) return;
          released = true;
          this.drainSqliteWaiters();
        });
      };
      this.sqliteWaiters.push(grant);
      timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        const idx = this.sqliteWaiters.indexOf(grant);
        if (idx >= 0) this.sqliteWaiters.splice(idx, 1);
        reject(Object.assign(new Error('SQLite acquisition timeout'), { code: 'DB_ACQUIRE_TIMEOUT' }));
      }, this.acquireTimeout);
    });
  }

  private execSqliteAll(sql: string, params: SQLInputValue[]) {
    const trackNonOrder = SQL_WRITE_RE.test(sql) && !ORDER_STATS_TABLE_RE.test(sql);
    const before = trackNonOrder ? this.sqliteTotalChanges() : 0;
    try {
      const rows = this.prepareSqlite(sql).all(...params) as Row[];
      if (trackNonOrder) this._nonOrderChanges += this.sqliteTotalChanges() - before;
      return { rows, changes: 0 };
    } catch (error) {
      this.sqliteStatements.delete(sql);
      throw error;
    }
  }

  private execSqliteRun(sql: string, params: SQLInputValue[]) {
    const trackNonOrder = !ORDER_STATS_TABLE_RE.test(sql);
    const before = trackNonOrder ? this.sqliteTotalChanges() : 0;
    try {
      const result = this.prepareSqlite(sql).run(...params);
      if (trackNonOrder) this._nonOrderChanges += this.sqliteTotalChanges() - before;
      return result;
    } catch (error) {
      this.sqliteStatements.delete(sql);
      throw error;
    }
  }

  private async query(sql: string, params: SQLInputValue[] = []) {
    const owner = this.owner();
    if (this.pool) {
      if (owner?.clientFailure) throw owner.clientFailure;
      const result = await (owner?.client ?? this.pool).query(postgresSql(sql), params);
      return { rows: (result.rows ?? []) as Row[], changes: result.rowCount ?? 0 };
    }
    if (!owner?.active && !this.sqliteLocked && !this.sqliteFailure) {
      return this.execSqliteAll(sql, params);
    }
    const release = owner?.active ? undefined : await this.sqliteLock();
    try {
      return this.execSqliteAll(sql, params);
    } finally { release?.(); }
  }
  async all(sql: string, ...params: SQLInputValue[]): Promise<Row[]> { return (await this.query(sql, params)).rows; }
  async one(sql: string, ...params: SQLInputValue[]): Promise<Row | undefined> { return (await this.all(sql, ...params))[0]; }
  async run(sql: string, ...params: SQLInputValue[]): Promise<WriteResult> {
    this.owner()?.memo.clear();
    if (this.pool) {
      const ignore = /\bINSERT OR IGNORE\b/i.test(sql);
      sql = sql.replace(/\bINSERT OR IGNORE\b/i, 'INSERT');
      if (ignore) sql += ' ON CONFLICT DO NOTHING';
      if (/^\s*INSERT\b/i.test(sql) && !/\bRETURNING\b/i.test(sql)) sql += ' RETURNING *';
      const result = await this.query(sql, params);
      return { changes: result.changes, lastInsertRowid: result.rows[0]?.id ?? 0 };
    }
    const owner = this.owner();
    if (!owner?.active && !this.sqliteLocked && !this.sqliteFailure) {
      return this.execSqliteRun(sql, params);
    }
    const release = owner?.active ? undefined : await this.sqliteLock();
    try { return this.execSqliteRun(sql, params); }
    finally { release?.(); }
  }

  private async releaseEnvelopeSavepoint(owner: Owner, savepoint: { name: string; effects: number; rollbackEffects: number }, rollback: boolean): Promise<Effect[]> {
    try {
      if (!rollback) {
        await this.run(`RELEASE SAVEPOINT ${savepoint.name}`);
        return [];
      }
      await this.run(`ROLLBACK TO SAVEPOINT ${savepoint.name}`);
      await this.run(`RELEASE SAVEPOINT ${savepoint.name}`);
      owner.pending.length = savepoint.effects;
      return owner.rollbackEffects.splice(savepoint.rollbackEffects);
    } catch (error) {
      owner.rollbackOnly ??= { error };
      throw error;
    }
  }

  private async execEnvelopeSavepoint(owner: Owner, command: 'BEGIN' | 'BEGIN IMMEDIATE' | 'COMMIT' | 'ROLLBACK') {
    const stack = owner.savepoints!;
    if (command.startsWith('BEGIN')) {
      const name = `legacy_${stack.length}`;
      await this.run(`SAVEPOINT ${name}`);
      stack.push({ name, effects: owner.pending.length, rollbackEffects: owner.rollbackEffects.length });
      return;
    }
    const savepoint = stack.pop();
    if (!savepoint) { if (command === 'ROLLBACK') return; throw new Error('Missing legacy transaction'); }
    const rolledBack = await this.releaseEnvelopeSavepoint(owner, savepoint, command === 'ROLLBACK');
    if (rolledBack.length) await this.runEffects(rolledBack, 'rollback_effect_failed');
  }

  /** Legacy boundaries retain their deliberate commit-before-error semantics. No implicit nesting. */
  async exec(command: 'BEGIN' | 'BEGIN IMMEDIATE' | 'COMMIT' | 'ROLLBACK') {
    const owner = this.owner();
    if (!owner) throw new Error('Transactions require an owned request scope');
    owner.memo.clear();
    if (owner.envelope) {
      await this.execEnvelopeSavepoint(owner, command);
      return;
    }
    if (command.startsWith('BEGIN')) {
      if (owner.active) throw new Error('Nested transaction requires an explicit savepoint');
      if (this.pool) {
        owner.client = await this.pool.connect();
        owner.clientFailure = undefined;
        owner.clientError = error => { owner.clientFailure = error; };
        owner.client.on('error', owner.clientError);
        try { await owner.client.query('BEGIN'); }
        catch (error) { this.releaseClient(owner, true); throw error; }
      } else {
        owner.release = await this.sqliteLock();
        try { this.sqlite!.exec('BEGIN IMMEDIATE'); }
        catch (error) { owner.release(); owner.release = undefined; throw error; }
      }
      owner.active = true;
      if (owner.guard) {
        try { await owner.guard(); }
        catch (error) { await this.rollbackQuietly(owner); throw error; }
      }
      return;
    }
    if (!owner.active) { if (command === 'ROLLBACK') return; throw new Error('No owned transaction'); }
    if (command === 'COMMIT' && owner.rollbackOnly) {
      const { error } = owner.rollbackOnly;
      await this.rollbackQuietly(owner);
      throw error;
    }
    let rolledBack: Effect[] = [];
    try {
      if (owner.clientFailure) throw owner.clientFailure;
      if (owner.client) {
        const result = await owner.client.query(command);
        if (command === 'COMMIT' && result.command !== 'COMMIT')
          throw Object.assign(new Error('PostgreSQL rolled back an aborted transaction'), { code: 'DB_TRANSACTION_ABORTED' });
      }
      else this.sqlite!.exec(command);
      if (command === 'COMMIT') owner.committed.push(...owner.pending);
      else rolledBack = owner.rollbackEffects.splice(0);
    } catch (error) {
      // COMMIT failure has an unknown outcome on connection loss: never replay or publish.
      if (owner.client) this.releaseClient(owner, true);
      else if (this.sqlite?.isTransaction) {
        try { this.sqlite.exec('ROLLBACK'); }
        catch (cause) {
          // Never lend a connection that may still hold another request's writes.
          if (this.sqlite.isTransaction) this.sqliteFailure = Object.assign(new Error('SQLite rollback failed', { cause }), { code: 'DB_TRANSACTION_ABORTED' });
        }
      }
      throw error;
    } finally {
      owner.pending.length = 0;
      owner.rollbackEffects.length = 0;
      owner.active = false;
      owner.rollbackOnly = undefined;
      this.releaseClient(owner);
      owner.release?.(); owner.release = undefined;
    }
    if (rolledBack.length) await this.runEffects(rolledBack, 'rollback_effect_failed');
  }

  /** Preserve the work error while exec disposes of any unusable connection. */
  private async rollbackQuietly(owner: Owner) {
    if (owner.active) try { await this.exec('ROLLBACK'); } catch { return false; }
    return true;
  }

  async rollbackAfterError(error: unknown): Promise<never> {
    const owner = this.owner()!;
    // A failed legacy release has already invalidated the envelope. Do not roll back its parent savepoint here.
    if (owner.envelope && owner.rollbackOnly) throw error;
    if (!await this.rollbackQuietly(owner) && owner.active) owner.rollbackOnly = { error };
    throw error;
  }

  async sqliteModeWrite<T>(work: () => Promise<T>): Promise<T> {
    if (this.backend !== 'sqlite' || this.inTransaction) throw new Error('Profile writes need an owned SQLite transaction');
    return this.scope(async () => {
      await this.exec('BEGIN IMMEDIATE');
      const owner = this.owner()!;
      try {
        owner.envelope = true; owner.savepoints = [];
        const result = await work();
        if (owner.savepoints.length) throw new Error('Unclosed profile transaction');
        owner.envelope = false;
        await this.exec('COMMIT');
        return result;
      } catch (error) {
        throw owner.rollbackOnly ? owner.rollbackOnly.error : error;
      } finally {
        owner.envelope = false; owner.savepoints = undefined;
        await this.rollbackQuietly(owner);
      }
    });
  }

  /** Roll back a business mutation while keeping earlier writes in its transaction. */
  async savepoint<T>(work: () => Promise<T>): Promise<T> {
    const owner = this.owner();
    if (!owner?.active) throw new Error('Savepoints require an active transaction');
    const effects = owner.pending.length;
    const rollbackStart = owner.rollbackEffects.length;
    await this.run('SAVEPOINT business_mutation');
    try {
      const result = await work();
      await this.run('RELEASE SAVEPOINT business_mutation');
      return result;
    } catch (error) {
      let rolledBack: Effect[] = [];
      try {
        await this.run('ROLLBACK TO SAVEPOINT business_mutation');
        await this.run('RELEASE SAVEPOINT business_mutation');
        owner.pending.length = effects;
        rolledBack = owner.rollbackEffects.splice(rollbackStart);
      } catch { owner.rollbackOnly ??= { error }; }
      if (rolledBack.length) await this.runEffects(rolledBack, 'rollback_effect_failed');
      throw error;
    }
  }

  /** PG request envelope keeps legacy commit boundaries as savepoints until durable intents exist. */
  async atomic<T>(actor: { id?: number; purpose?: string; correlationId?: string }, work: () => Promise<T>): Promise<T> {
    if (this.backend !== 'postgres') return this.scope(work);
    return this.scope(async () => {
      if (this.inTransaction) return work();
      await this.exec('BEGIN');
      const owner = this.owner()!;
      try {
        await this.one("SELECT set_config('wind.actor_id', ?, true), set_config('wind.system_purpose', ?, true), set_config('wind.correlation_id', ?, true)",
          actor.id === undefined ? '' : String(actor.id), actor.purpose ?? 'http_public', actor.correlationId ?? '');
        owner.envelope = true; owner.savepoints = [];
        const value = await work();
        if (owner.savepoints.length) throw new Error('Unclosed legacy transaction');
        owner.envelope = false;
        await this.exec('COMMIT');
        return value;
      } catch (error) {
        const failure = owner.rollbackOnly ? owner.rollbackOnly.error : error;
        owner.envelope = false;
        await this.rollbackQuietly(owner);
        throw failure;
      } finally { owner.envelope = false; owner.savepoints = undefined; }
    });
  }

  private releaseClient(owner: Owner, destroy = false) {
    const client = owner.client;
    if (!client) return;
    client.release(destroy);
    if (owner.clientError) client.off('error', owner.clientError);
    owner.client = undefined; owner.clientError = undefined; owner.clientFailure = undefined;
  }

  /** Retry only a caller-certified replay-safe DB-only unit, with an unchanged command ID. */
  async transaction<T>(work: (commandId: string) => Promise<T>, options: { commandId: string; replaySafe?: boolean; maxAttempts?: number }) {
    if (!options.commandId || (options.maxAttempts !== undefined && (!Number.isSafeInteger(options.maxAttempts) || options.maxAttempts < 1)))
      throw new Error('Replay-safe transactions require a stable command ID and a positive integer attempt bound');
    const attempts = options.replaySafe ? Math.min(3, Math.max(1, options.maxAttempts ?? 3)) : 1;
    return this.scope(async () => {
      if (this.inTransaction) throw new Error('Cannot retry a nested transaction');
      const owner = this.owner()!;
      for (let attempt = 1; ; attempt++) {
        try {
          await this.exec('BEGIN');
          const value = await work(options.commandId);
          await this.exec('COMMIT');
          return value;
        } catch (error) {
          const failure = owner.rollbackOnly ? owner.rollbackOnly.error : error;
          const rolledBack = await this.rollbackQuietly(owner);
          if (!rolledBack || attempt >= attempts || !['40001', '40P01'].includes((failure as { code?: string } | null)?.code ?? '')) throw failure;
          await new Promise(done => setTimeout(done, 10 * attempt));
        }
      }
    });
  }

  /** Transaction-scoped advisory lock: migration work and its lock commit or roll back together. */
  async migrate(key: number, work: () => Promise<void>) {
    return this.transaction(async () => {
      if (this.pool) await this.one('SELECT pg_advisory_xact_lock(?)', key);
      await work();
    }, { commandId: `migration:${key}` });
  }
  async close() { this.sqliteStatements.clear(); await this.pool?.end(); }
}
