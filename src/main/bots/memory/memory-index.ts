// Disposable local SQLite FTS5 bilingual search engine (node:sqlite + openVersionedCacheDatabase).
import * as fs from 'node:fs'
import { join } from 'node:path'
import * as L from '../../../shared/bot-memory/ledger'
import type SyncDatabase from '../../sqlite/sync-database'
import { openVersionedCacheDatabase } from '../../sqlite/versioned-cache-database'
import { LEDGER_REL_PATH, readLedgerEvents, sha256Hex } from './ledger-io'
import * as T from './tokenize'

export const MEMORY_INDEX_SCHEMA_VERSION = 1
const DDL =
  "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS file_state (path TEXT PRIMARY KEY, mtime_ms REAL NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL); CREATE TABLE IF NOT EXISTS docs (doc_id TEXT PRIMARY KEY, entry_id TEXT, source_path TEXT NOT NULL, kind TEXT, scope TEXT, authority TEXT, status TEXT NOT NULL, created_at TEXT, valid_at TEXT, valid_until TEXT, superseded_by TEXT, body TEXT NOT NULL, mtime_ms REAL NOT NULL); CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(doc_id UNINDEXED, latin_text, cjk_bi, cjk_uni, symbols, tokenize='unicode61 remove_diacritics 2'); CREATE VIRTUAL TABLE IF NOT EXISTS memory_tri USING fts5(doc_id UNINDEXED, raw_text, tokenize='trigram');"
const DOC_SQL =
  'SELECT doc_id AS docId, entry_id AS entryId, source_path AS sourcePath, kind, scope, authority, status, created_at AS createdAt, valid_at AS validAt, valid_until AS validUntil, superseded_by AS supersededBy, body FROM docs WHERE doc_id = ?'
const FTS_SQL =
  'SELECT doc_id FROM memory_fts WHERE memory_fts MATCH ? ORDER BY bm25(memory_fts) LIMIT ?'
const TRI_SQL = 'SELECT doc_id FROM memory_tri WHERE raw_text MATCH ? LIMIT 25'
const SEQ_SQL = "SELECT value FROM meta WHERE key = 'ledger_seq'"
const WIPE_SQL =
  "DELETE FROM docs; DELETE FROM memory_fts; DELETE FROM memory_tri; DELETE FROM file_state; DELETE FROM meta WHERE key = 'ledger_seq';"

type Opt = string | null
type DocRec = Pick<L.MemoryEntry, 'scope' | 'status' | 'supersededBy' | 'validAt' | 'validUntil'> &
  Record<'docId' | 'sourcePath' | 'body', string> &
  Record<'entryId' | 'createdAt', Opt> & {
    kind: L.MemoryKind | null
    authority: L.MemoryAuthority | null
  }
export type MemorySearchHit = Omit<DocRec, 'supersededBy'> & {
  score: number
  injectedFromSuperseded?: string
}
export type MemorySearchOptions = Partial<
  Record<'includeHistory' | 'useCjkBigrams' | 'useTrigram' | 'useSuccessorInjection', boolean>
> & { limit?: number; tier?: 'ledger' | 'notes' | 'journal'; since?: string }

function openDb(p: string, busyTimeoutMs: number) {
  const o = { version: MEMORY_INDEX_SCHEMA_VERSION, sql: DDL, busyTimeoutMs }
  const db = openVersionedCacheDatabase(p, o)
  db.exec('PRAGMA synchronous = OFF; PRAGMA cache_size = -512; PRAGMA temp_store = FILE;')
  return db
}
export class BotMemoryIndex {
  private stmts = new Map<string, ReturnType<SyncDatabase['prepare']>>()
  private constructor(
    private db: SyncDatabase,
    private dbPath: string,
    private busyMs: number
  ) {}
  static open = (p: string, ms = 3000) => new BotMemoryIndex(openDb(p, ms), p, ms)
  private stmt = (s: string) => this.stmts.get(s) ?? this.stmts.set(s, this.db.prepare(s)).get(s)!
  private run = (s: string, ...a: (string | number | null)[]) => this.stmt(s).run(...a)
  private all<T>(s: string, ...a: (string | number | null)[]): T[] {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: SQLite SELECT columns match caller's row shape T.
    return this.stmt(s).all(...a) as T[]
  }
  private get<T>(s: string, ...a: (string | number | null)[]): T | undefined {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: SQLite SELECT columns match caller's row shape T.
    return this.stmt(s).get(...a) as T | undefined
  }
  shrinkMemory() {
    try {
      this.db.pragma('shrink_memory')
    } catch {
      /* disposable */
    }
  }
  dispose() {
    this.stmts.clear()
    this.db.close()
  }
  private delIdx(id: string) {
    this.run('DELETE FROM memory_fts WHERE doc_id = ?', id)
    this.run('DELETE FROM memory_tri WHERE doc_id = ?', id)
  }
  private upsert(d: T.MdDoc, scope: Opt = null, fresh = false) {
    if (!fresh) {
      this.delIdx(d.docId)
    }
    this.stmt('INSERT OR REPLACE INTO docs VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').run(...d.vals)
    const f = T.extractIndexFields(d.body, scope)
    const a = [d.docId, f.latinText, f.cjkBi, f.cjkUni, f.symbols]
    this.stmt('INSERT INTO memory_fts VALUES (?,?,?,?,?)').run(...a)
    this.stmt('INSERT INTO memory_tri VALUES (?,?)').run(
      d.docId,
      scope ? `${scope} ${d.body}` : d.body
    )
  }
  private putEntry(e: L.MemoryEntry, mt: number, fresh = false) {
    const docId = `ledger:${e.id}`
    const vals: (string | number | null)[] = [docId, e.id, 'memory/ledger.jsonl', e.kind, e.scope]
    vals.push(
      e.authority,
      e.status,
      e.createdAt,
      e.validAt,
      e.validUntil,
      e.supersededBy,
      e.text,
      mt
    )
    this.upsert({ docId, body: e.text, vals }, e.scope, fresh)
  }
  private delSrc(p: string) {
    const rs = this.all<{ doc_id: string }>('SELECT doc_id FROM docs WHERE source_path = ?', p)
    rs.forEach((r) => this.delIdx(r.doc_id))
    this.run('DELETE FROM docs WHERE source_path = ?', p)
  }

  sync(botFolder: string, opts: { forceRebuild?: boolean } = {}) {
    if (this.dbPath !== ':memory:' && !fs.existsSync(this.dbPath)) {
      this.dispose()
      this.db = openDb(this.dbPath, this.busyMs)
    }
    type St = { path: string; mtime_ms: number; size: number }
    const prevMap = new Map(
      this.all<St>('SELECT path, mtime_ms, size FROM file_state').map((r) => [r.path, r])
    )
    const cur = new Set<string>()
    const lAbs = join(botFolder, LEDGER_REL_PATH)
    const lRel = 'memory/ledger.jsonl'
    let syncedFiles = 0
    const syncIf = (rel: string, abs: string, fn: (st: fs.Stats, prev?: St) => string) => {
      cur.add(rel)
      const [st, prev] = [fs.statSync(abs), prevMap.get(rel)]
      if (!prev || prev.mtime_ms !== st.mtimeMs || prev.size !== st.size) {
        const h = fn(st, prev)
        this.run('INSERT OR REPLACE INTO file_state VALUES (?,?,?,?)', rel, st.mtimeMs, st.size, h)
        syncedFiles += 1
      }
    }
    this.db.exec('BEGIN IMMEDIATE')
    try {
      if (opts.forceRebuild) {
        this.db.exec(WIPE_SQL)
        prevMap.clear()
      }
      if (fs.existsSync(lAbs)) {
        syncIf(lRel, lAbs, (st, prev) => {
          const { events } = readLedgerEvents(botFolder)
          const folded = L.foldLedger(events)
          const seq = Number(this.get<{ value: string }>(SEQ_SQL)?.value ?? '0')
          const tail = events.filter((e) => e.seq > seq)
          const big = tail.some(
            (e) => e.op === 'revert' || e.op === 'consolidate' || (e.op === 'forget' && e.purged)
          )
          if (!prev || !seq || st.size < prev.size || big) {
            if (!opts.forceRebuild) {
              this.delSrc(lRel)
            }
            folded.entries.forEach((e) => this.putEntry(e, st.mtimeMs, true))
          } else {
            const ids = tail.flatMap((e) =>
              e.op === 'supersede' ? [e.oldId, e.new.id] : 'id' in e ? [e.id] : []
            )
            for (const id of new Set(ids)) {
              const e = folded.entries.get(id)
              if (e) {
                this.putEntry(e, st.mtimeMs)
              }
            }
          }
          this.run("INSERT OR REPLACE INTO meta VALUES ('ledger_seq', ?)", String(folded.lastSeq))
          return sha256Hex(`${folded.lastSeq}:${st.size}`)
        })
      }
      for (const rel of T.scanMdFiles(botFolder)) {
        syncIf(rel, join(botFolder, rel), (st) => {
          this.delSrc(rel)
          const txt = fs.readFileSync(join(botFolder, rel), 'utf8')
          T.parseMdDocRows(rel, txt, st.mtimeMs).forEach((d) => this.upsert(d))
          return `${st.mtimeMs}:${st.size}`
        })
      }
      for (const old of [...prevMap.keys()].filter((k) => !cur.has(k))) {
        this.delSrc(old)
        this.run('DELETE FROM file_state WHERE path = ?', old)
        syncedFiles += 1
      }
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
    const indexedDocs = this.get<{ c: number }>('SELECT COUNT(*) AS c FROM docs')!.c
    this.stmts.clear()
    this.shrinkMemory()
    return { rebuilt: Boolean(opts.forceRebuild), syncedFiles, indexedDocs }
  }

  private resolveSucc(doc: DocRec): DocRec | null {
    let cur = doc
    for (const seen = new Set([cur.docId]); cur.supersededBy;) {
      const id = `ledger:${cur.supersededBy}`
      const next = seen.has(id) ? undefined : this.get<DocRec>(DOC_SQL, id)
      if (!next) {
        break
      }
      seen.add((cur = next).docId)
    }
    return cur.docId !== doc.docId && cur.status === 'active' ? cur : null
  }

  search(query: string, opts: MemorySearchOptions = {}): MemorySearchHit[] {
    const limit = Math.max(1, opts.limit ?? 5)
    const [incH, useCjk] = [opts.includeHistory === true, opts.useCjkBigrams !== false]
    const [q, rrf] = [T.parseSearchQuery(query, useCjk), new Map<string, number>()]
    const or = (c: string, xs: readonly string[]) =>
      xs.map((x) => `${c}:${T.escFts(x)}`).join(' OR ')
    const addQ = (sql: string, args: (string | number)[], w: number) => {
      try {
        this.all<{ doc_id: string }>(sql, ...args).forEach((r, i) =>
          rrf.set(r.doc_id, (rrf.get(r.doc_id) ?? 0) + w / (61 + i))
        )
      } catch {
        /* ignore */
      }
    }
    const fts = (c: string, xs: readonly string[], cap: number, w: number) => {
      if (xs.length) {
        addQ(FTS_SQL, [or(c, xs), cap], w)
      }
    }
    fts('symbols', q.syms.map(T.encSym), 25, 3)
    fts('latin_text', q.latin.slice(0, 20), q.syms.length && rrf.size ? 25 : 65, 1.5)
    fts('latin_text', q.gEn.slice(0, 40), 85, 1.45)
    fts('cjk_bi', q.gBi.slice(0, 24), 45, 1.1)
    if (q.ents.length) {
      const entP = new Set(q.ents.flatMap((e) => [e, ...e.split('-')]))
      const tTerms = [...q.gEn, ...q.latin.filter((x) => !entP.has(x))].slice(0, 40)
      if (tTerms.length) {
        addQ(FTS_SQL, [`(${or('latin_text', q.ents)}) AND (${or('latin_text', tTerms)})`, 60], 3)
      }
    }
    if (useCjk && q.bi.length) {
      fts('cjk_bi', q.bi.slice(0, 24), 75, 2)
      fts('cjk_uni', q.uni.slice(0, 20), 40, 0.35)
    } else if (!useCjk && q.cjkRuns.length) {
      fts('latin_text', q.cjkRuns.slice(0, 8), 40, 1)
    }
    if (opts.useTrigram !== false && rrf.size < 12) {
      const tris = [...q.syms, ...q.baseLat.filter((w) => w.length >= 3)].slice(0, 4)
      tris.forEach((t) => addQ(TRI_SQL, [T.escFts(t)], 0.8))
    }
    const hits = new Map<string, MemorySearchHit>()
    const top = [...rrf.entries()].toSorted((a, b) => b[1] - a[1]).slice(0, 70)
    const useS = opts.useSuccessorInjection !== false
    for (const [docId, base] of top) {
      const doc = this.get<DocRec>(DOC_SQL, docId)
      const succ = doc?.status === 'superseded' && useS ? this.resolveSucc(doc) : null
      if (!doc || !T.docEligible(doc, opts, incH, Boolean(succ))) {
        continue
      }
      const [eff, from] = succ ? [succ, doc.entryId ?? doc.docId] : [doc, undefined]
      const score = T.scoreSearchDoc(eff, base, from, q, succ ? doc : undefined)
      if (score !== null && score > (hits.get(eff.docId)?.score ?? -Infinity)) {
        const { supersededBy: _, ...rest } = eff
        hits.set(eff.docId, { ...rest, score, ...(from && { injectedFromSuperseded: from }) })
      }
    }
    return [...hits.values()]
      .toSorted((a, b) => b.score - a.score || a.docId.localeCompare(b.docId))
      .slice(0, limit)
  }
}

export function callBotMemoryIndexOp(idx: BotMemoryIndex, op: string, a: readonly unknown[]) {
  if (typeof a[0] === 'string' && op === 'sync') {
    const f = Boolean(
      a[1] && typeof a[1] === 'object' && 'forceRebuild' in a[1] && a[1].forceRebuild
    )
    return idx.sync(a[0], f ? { forceRebuild: true } : undefined)
  }
  if (typeof a[0] === 'string' && op === 'search') {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: worker RPC forwards validated MemorySearchOptions from KnotportRuntime.
    return idx.search(a[0], a[1] as MemorySearchOptions | undefined)
  }
  throw new Error(`Unknown memory index op: ${op}`)
}
