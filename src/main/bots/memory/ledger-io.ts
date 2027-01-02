// Low-level ledger I/O, path allowlist, torn-tail recovery, materialized view, legacy migration.
import { createHash, randomBytes } from 'node:crypto'
import * as fs from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import * as z from 'zod'
import * as L from '../../../shared/bot-memory/ledger'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { renderDreamFiles } from './dream-files'

export const LEDGER_REL_PATH = join('memory', 'ledger.jsonl')
const META_REL = join('memory', '.render-meta.json')
const BACKUP_REL = join('memory', 'legacy-backup', 'MEMORY.md.bak')
const B32 = '0123456789abcdefghjkmnpqrstvwxyz'
const ALLOW =
  /^(?:MEMORY\.md|memory\/(?:ledger\.jsonl|archive\.md|_dream-lessons\.md|\.render-meta\.json|(?:notes|journal|legacy-backup)\/.+))$/
type Opt = string | null
export type MemoryCaller = { authority: L.MemoryAuthority; source: Opt; sessionId?: string }
export type EntryWriteInput = Partial<Omit<L.EntryFields, 'text'>> & {
  text: string
  reason?: string
  at?: string
}

export class BotMemoryError extends Error {
  readonly code: string
  constructor(code: string, msg: string) {
    super(msg)
    this.code = code
  }
}
export const generateMemoryId = () =>
  `m_${Array.from(randomBytes(8), (v) => B32[v % 32]!).join('')}`
export const failMemory = (code: string, msg: string): never => {
  throw new BotMemoryError(code, msg)
}
export const sha256Hex = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')
export const nowIso = () => new Date().toISOString()
export const mkEv = (op: string, c: MemoryCaller, body: Record<string, unknown>, at = nowIso()) => {
  const raw = { v: 1, seq: 0, at, op, authority: c.authority, source: c.source, ...body }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: callers supply op-matched event body fields checked by ledger fold.
  return raw as L.LedgerEvent
}

export function assertAllowedMemoryPath(dir: string, target: string): string {
  const rel = relative(resolve(dir), resolve(target)).replace(/\\/g, '/')
  if (rel.startsWith('..') || !ALLOW.test(rel)) {
    failMemory('forbidden_path', `Refused write: ${rel}`)
  }
  return resolve(target)
}
export function atomicWriteUtf8(dir: string, target: string, content: string): void {
  const abs = assertAllowedMemoryPath(dir, target)
  fs.mkdirSync(dirname(abs), { recursive: true })
  const tmp = `${abs}.tmp.${process.pid}.${randomBytes(4).toString('hex')}`
  fs.writeFileSync(tmp, content, 'utf8')
  try {
    fs.renameSync(tmp, abs)
  } catch (e) {
    fs.rmSync(tmp, { force: true })
    throw e
  }
}
export function chainEvents(drafts: readonly L.LedgerEvent[], startSeq = 0, startPrev?: string) {
  let [seq, prev] = [startSeq, startPrev]
  const [stamped, lines]: [L.LedgerEvent[], string[]] = [[], []]
  for (const d of drafts) {
    const ev: L.LedgerEvent = { ...d, seq: ++seq, ...(prev && { prev }) }
    const raw = JSON.stringify(ev)
    prev = `sha256:${sha256Hex(raw)}`
    stamped.push(ev)
    lines.push(raw)
  }
  return { stamped, lines }
}
export function readLedgerEvents(dir: string) {
  const p = join(dir, LEDGER_REL_PATH)
  const events: L.LedgerEvent[] = []
  let [lastValid, repairedTornTail]: [Opt, boolean] = [null, false]
  if (!fs.existsSync(p)) {
    return { events, lastLineSha: lastValid, repairedTornTail }
  }
  const rows = fs.readFileSync(p, 'utf8').trimEnd().split('\n')
  rows.forEach((raw, i) => {
    const line = raw.trim()
    if (!line) {
      return
    }
    try {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: validated v===1, numeric seq, and string op below.
      const ev = JSON.parse(line) as L.LedgerEvent
      if (ev?.v === 1 && typeof ev.seq === 'number' && typeof ev.op === 'string') {
        events.push(ev)
        lastValid = line
        return
      }
    } catch {
      /* corrupt */
    }
    repairedTornTail = repairedTornTail || i === rows.length - 1
  })
  if (repairedTornTail) {
    atomicWriteUtf8(dir, p, events.map((e) => `${JSON.stringify(e)}\n`).join(''))
  }
  const lastLineSha = lastValid ? `sha256:${sha256Hex(lastValid)}` : null
  return { events, lastLineSha, repairedTornTail }
}
function memoryNotes(dir: string) {
  const nDir = join(dir, 'memory', 'notes')
  const files = fs.existsSync(nDir) ? fs.readdirSync(nDir).filter((n) => n.endsWith('.md')) : []
  return files.toSorted().map((n) => {
    const title = /^#\s+(.+)$/m.exec(fs.readFileSync(join(nDir, n), 'utf8'))?.[1]?.trim()
    return { path: `memory/notes/${n}`, title: title ?? n.slice(0, -3) }
  })
}
export function writeMat(dir: string, state: L.FoldedLedger, todayIso?: string, pin = true) {
  const notes = memoryNotes(dir)
  const options = { todayIso, notes, pinOwnerRules: pin }
  const r =
    state.dreamThrough === undefined
      ? L.renderMemoryMarkdown(state, options)
      : renderDreamFiles(dir, state, options, atomicWriteUtf8)
  atomicWriteUtf8(dir, join(dir, 'MEMORY.md'), r.markdown)
  const meta = JSON.stringify({
    lastSeq: state.lastSeq,
    lastRenderedSha: sha256Hex(r.markdown),
    shownIds: r.shownIds
  })
  atomicWriteUtf8(dir, join(dir, META_REL), `${meta}\n`)
}
const RenderMetaSchema = lazyZodSchema(() =>
  z.object({
    lastSeq: z.number().int().nonnegative(),
    lastRenderedSha: z.string().regex(/^[0-9a-f]{64}$/),
    /** The entries the file was written with. Older versions did not note them. */
    shownIds: z.array(z.string()).optional()
  })
)
export type MemoryFileCheck =
  | { status: 'missing' }
  /** The file, or the record of what was last written to it, cannot be read. */
  | { status: 'unverifiable' }
  | { status: 'unchanged' | 'changed'; disk: string; lastSeq: number; shownIds?: string[] }

/** Compares MEMORY.md with what was last written to it. */
export function checkMemoryFile(dir: string): MemoryFileCheck {
  let disk: string
  try {
    disk = fs.readFileSync(join(dir, 'MEMORY.md'), 'utf8')
  } catch (error) {
    const gone = error instanceof Error && 'code' in error && error.code === 'ENOENT'
    return { status: gone ? 'missing' : 'unverifiable' }
  }
  try {
    const raw: unknown = JSON.parse(fs.readFileSync(join(dir, META_REL), 'utf8'))
    const { lastRenderedSha, ...rendered } = RenderMetaSchema.parse(raw)
    const status = sha256Hex(disk) === lastRenderedSha ? 'unchanged' : 'changed'
    return { status, disk, ...rendered }
  } catch {
    return { status: 'unverifiable' }
  }
}

export function repairMaterializedMemory(dir: string, state: L.FoldedLedger): void {
  if (state.dreamThrough === undefined) {
    return
  }
  let lastSeq: unknown
  try {
    lastSeq = JSON.parse(fs.readFileSync(join(dir, META_REL), 'utf8')).lastSeq
  } catch {
    // A temporary file or a missing marker does not supersede the committed ledger.
  }
  if (lastSeq !== state.lastSeq) {
    writeMat(dir, state)
  }
}
export function mkEntryBody(
  i: EntryWriteInput,
  text: string,
  at: string,
  id: string,
  kind: L.MemoryKind,
  scope: Opt
) {
  const hasD = i.validAt !== undefined || i.validUntil !== undefined
  const d = hasD
    ? { validAt: i.validAt ?? null, validUntil: i.validUntil ?? null }
    : L.anchorRelativeDate(text, at.slice(0, 10))
  return { id, kind, scope, text, ...d, noteRef: i.noteRef ?? null }
}
export function factToAdd(f: L.BotMemoryFact, auth: L.MemoryAuthority, source: string, at: string) {
  const text = L.normalizeMemoryText(f.text)
  const m = /^(rule|prefers|decided|lesson|fact|ref)(?:\s*\(([^()]{1,40})\))?\s*:\s*/i.exec(text)
  const rk = m?.[1]?.toLowerCase()
  const found = rk ? L.MEMORY_KINDS.find((x) => x.startsWith(rk.slice(0, 3))) : undefined
  const k: L.MemoryKind = found ?? (auth === 'owner' ? 'rule' : 'fact')
  const body = mkEntryBody(
    { text },
    text,
    at,
    f.id ?? generateMemoryId(),
    k,
    m?.[2]?.trim() || null
  )
  return mkEv('add', { authority: auth, source }, body, at)
}
type MigOpts = { todayIso?: string; nowIso?: string; pinOwnerRules?: boolean }
export function migrateLegacyBotMemory(dir: string, opts: MigOpts = {}) {
  const lp = join(dir, LEDGER_REL_PATH)
  const [mp, ap] = [join(dir, 'MEMORY.md'), join(dir, 'memory', 'archive.md')]
  const [hasM, hasA] = [fs.existsSync(mp), fs.existsSync(ap)]
  const backupPath: Opt = hasM ? assertAllowedMemoryPath(dir, join(dir, BACKUP_REL)) : null
  if (fs.existsSync(lp) || (!hasM && !hasA)) {
    return { migrated: false, importedActive: 0, importedArchived: 0, backupPath: null }
  }
  if (backupPath && !fs.existsSync(backupPath)) {
    fs.mkdirSync(dirname(backupPath), { recursive: true })
    fs.copyFileSync(mp, backupPath)
  }
  const [ts, drafts]: [string, L.LedgerEvent[]] = [opts.nowIso ?? nowIso(), []]
  const active = hasM ? L.parseBotMemoryFacts(fs.readFileSync(mp, 'utf8')) : []
  active.forEach((f) => {
    const auth: L.MemoryAuthority = f.source === null ? 'owner' : 'external'
    const at = f.date ? `${f.date}T12:00:00Z` : ts
    drafts.push(factToAdd(f, auth, f.source ?? 'legacy-migration', at))
  })
  const bot: MemoryCaller = { authority: 'bot', source: 'legacy-archive' }
  const ops: L.ConsolidateOp[] = []
  for (const raw of hasA ? fs.readFileSync(ap, 'utf8').split(/\r?\n/) : []) {
    const tr = raw.trim()
    const text = tr.startsWith('-') ? tr.replace(/^[-*]\s+|~~/g, '').trim() : ''
    if (!text) {
      continue
    }
    const [id, dm] = [generateMemoryId(), /^(\d{4}-\d{2}-\d{2})\s+(.*)$/.exec(text)]
    const body = { id, kind: 'fact', scope: null, text: dm ? dm[2]!.trim() : text }
    drafts.push(mkEv('add', bot, body, dm ? `${dm[1]}T12:00:00Z` : ts))
    ops.push({ op: 'archive', targetId: id, reason: 'legacy-archive' })
  }
  if (ops.length) {
    const body = { runId: 'legacy_archive_import', trigger: 'manual', ops }
    drafts.push(mkEv('consolidate', bot, body, ts))
  }
  const { stamped, lines } = chainEvents(drafts)
  atomicWriteUtf8(dir, lp, lines.length ? `${lines.join('\n')}\n` : '')
  writeMat(dir, L.foldLedger(stamped), opts.todayIso, opts.pinOwnerRules)
  return { migrated: true, importedActive: active.length, importedArchived: ops.length, backupPath }
}
