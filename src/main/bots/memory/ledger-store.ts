// Serialized per-bot ledger store backed by `memory/ledger.jsonl`.
import * as fs from 'node:fs'
import { dirname, join } from 'node:path'
import * as L from '../../../shared/bot-memory/ledger'
import * as V from '../../../shared/bot-memory/views'
import { DREAM_NOTE_LINE } from './dream-files'
import * as IO from './ledger-io'
export * from './ledger-io'

type ConEv = Extract<L.LedgerEvent, { op: 'consolidate' }>
type ConIn = Pick<ConEv, 'runId' | 'trigger' | 'model' | 'ops' | 'dream'> & {
  at?: string
  basedOn?: number
}
type ForgetOpts = { reason?: string; purge?: boolean }
type ReadRes = { events: L.LedgerEvent[]; lastLineSha: string | null }
const EMPTY_READ: ReadRes = { events: [], lastLineSha: null }
const checkText = (raw: string, label: string) => {
  const s = L.normalizeMemoryText(raw)
  return !s
    ? IO.failMemory('invalid_argument', `Missing ${label}`)
    : L.containsMemorySecret(s)
      ? IO.failMemory('secret_rejected', 'Refused secret-like text.')
      : s
}
const find = (s: L.FoldedLedger, q: string) =>
  s.entries.get(q) ??
  s.active.find((e) => L.normalizeMemoryText(e.text) === L.normalizeMemoryText(q))
const guard = (e: L.MemoryEntry, c: IO.MemoryCaller, v: string) => {
  if (!L.canMutateMemory(e, c.authority)) {
    IO.failMemory('authority_denied', `Cannot ${v} protected ${e.kind} ${e.id}`)
  }
}

export class BotMemoryLedgerStore {
  private readonly queues = new Map<string, Promise<unknown>>()
  private readonly versions = new Map<string, number>()
  private readonly undone = new Map<string, Set<string>>()
  private readonly onDirty?: (botId: string, folder: string, fullRebuild: boolean) => void
  constructor(opts: { onDirty?: (id: string, dir: string, full: boolean) => void } = {}) {
    this.onDirty = opts.onDirty
  }
  serialize<T>(id: string, step: () => Promise<T> | T): Promise<T> {
    const next = (this.queues.get(id) ?? Promise.resolve()).then(step, step)
    const noop = () => undefined
    this.queues.set(id, next.then(noop, noop))
    return next
  }
  version = (id: string) => this.versions.get(id) ?? 0
  undoneKnown = (id: string, rowId: string) => this.undone.get(id)?.has(rowId)
  removed = (id: string) => [this.queues, this.versions, this.undone].forEach((m) => m.delete(id))
  private setUndone = (id: string, s: L.FoldedLedger) =>
    this.undone.set(id, new Set([...s.revertedSeqs].map(String)))

  private commit(id: string, dir: string, evs: L.LedgerEvent[], prev: ReadRes, flg = 0) {
    const p = IO.assertAllowedMemoryPath(dir, join(dir, IO.LEDGER_REL_PATH))
    fs.mkdirSync(dirname(p), { recursive: true })
    const rw = Boolean(flg & 2)
    const base = rw ? EMPTY_READ : prev
    const last = base.events.at(-1)?.seq ?? 0
    const { stamped, lines } = IO.chainEvents(evs, last, base.lastLineSha ?? undefined)
    const chunk = `${lines.join('\n')}\n`
    if (rw) {
      IO.atomicWriteUtf8(dir, p, chunk)
    } else {
      fs.appendFileSync(p, chunk, 'utf8')
    }
    const state = L.foldLedger([...base.events, ...stamped])
    IO.writeMat(dir, state)
    this.setUndone(id, state)
    this.versions.set(id, this.version(id) + 1)
    this.onDirty?.(id, dir, Boolean(flg & 1))
    return state
  }
  private withDisk<T>(id: string, dir: string, fn: (r: ReadRes) => T) {
    return this.serialize(id, () => {
      IO.migrateLegacyBotMemory(dir)
      return fn(IO.readLedgerEvents(dir))
    })
  }
  private run<T>(id: string, dir: string, fn: (s: L.FoldedLedger, r: ReadRes) => T) {
    return this.withDisk(id, dir, (r) => fn(L.foldLedger(r.events), r))
  }
  ensureReady = (id: string, dir: string) =>
    this.run(id, dir, (s) => {
      IO.repairMaterializedMemory(dir, s)
      this.setUndone(id, s)
      return s
    })
  add = (id: string, dir: string, i: IO.EntryWriteInput, c: IO.MemoryCaller) =>
    this.run(id, dir, (cur, prev) => {
      const text = checkText(i.text, 'memory text')
      const dup = cur.active.find((e) => L.normalizeMemoryText(e.text) === text)
      if (dup) {
        return { entry: dup, alreadyInMemory: true, seq: cur.lastSeq }
      }
      const [at, eid] = [i.at ?? IO.nowIso(), i.id ?? IO.generateMemoryId()]
      const body = IO.mkEntryBody(i, text, at, eid, i.kind ?? 'fact', i.scope ?? null)
      const s = this.commit(id, dir, [IO.mkEv('add', c, body, at)], prev)
      return { entry: s.entries.get(eid)!, alreadyInMemory: false, seq: s.lastSeq }
    })
  supersede = (id: string, dir: string, oldId: string, i: IO.EntryWriteInput, c: IO.MemoryCaller) =>
    this.run(id, dir, (cur, prev) => {
      const text = checkText(i.text, 'replacement text')
      const old =
        cur.entries.get(oldId) ?? IO.failMemory('not_found', `Memory entry ${oldId} not found`)
      guard(old, c, 'supersede')
      const [at, nid] = [i.at ?? IO.nowIso(), IO.generateMemoryId()]
      const next = IO.mkEntryBody(i, text, at, nid, i.kind ?? old.kind, i.scope ?? old.scope)
      const body = { oldId, ...(i.reason && { reason: i.reason }), new: next }
      const s = this.commit(id, dir, [IO.mkEv('supersede', c, body, at)], prev)
      return { oldEntry: s.entries.get(oldId)!, newEntry: s.entries.get(nid)!, seq: s.lastSeq }
    })
  edit = (id: string, dir: string, q: string, newText: string, c: IO.MemoryCaller) =>
    this.run(id, dir, (cur, prev) => {
      const text = checkText(newText, 'replacement text')
      const t = find(cur, q) ?? IO.failMemory('not_found', 'Memory entry not found.')
      guard(t, c, 'edit')
      const at = IO.nowIso()
      const body = { id: t.id, text, ...L.anchorRelativeDate(text, at.slice(0, 10)) }
      const s = this.commit(id, dir, [IO.mkEv('edit', c, body, at)], prev)
      return { entry: s.entries.get(t.id)!, seq: s.lastSeq }
    })
  forget = (id: string, dir: string, q: string, c: IO.MemoryCaller, o: ForgetOpts = {}) =>
    this.run(id, dir, (cur, prev) => {
      const t = find(cur, q)
      if (!t || t.status === 'forgotten') {
        return { forgot: false, id: null, seq: cur.lastSeq }
      }
      guard(t, c, 'forget')
      const b = {
        id: t.id,
        ...(o.reason && { reason: o.reason }),
        ...(o.purge && { purged: true })
      }
      const ev = IO.mkEv('forget', c, b)
      if (!o.purge) {
        return { forgot: true, id: t.id, seq: this.commit(id, dir, [ev], prev).lastSeq }
      }
      if (c.authority !== 'owner') {
        IO.failMemory('authority_denied', 'Owner only --purge.')
      }
      const scrub = (e: L.LedgerEvent): L.LedgerEvent => {
        if (e.op === 'consolidate') {
          return {
            ...e,
            ops: e.ops.map((op) =>
              op.op === 'learn' && op.entry.id === t.id
                ? { ...op, entry: { ...op.entry, text: '[purged]' } }
                : op
            )
          }
        }
        if ((e.op === 'add' || e.op === 'edit') && e.id === t.id) {
          return { ...e, text: '[purged]' }
        }
        return e.op === 'supersede' && e.new.id === t.id
          ? { ...e, new: { ...e.new, text: '[purged]' } }
          : e
      }
      const s = this.commit(id, dir, [...prev.events.map(scrub), ev], prev, 3)
      return { forgot: true, id: t.id, seq: s.lastSeq }
    })
  commitConsolidation = (id: string, dir: string, i: ConIn, c: IO.MemoryCaller) =>
    this.withDisk(id, dir, (prev) => {
      if (i.basedOn !== undefined && i.basedOn !== (prev.events.at(-1)?.seq ?? 0)) {
        IO.failMemory('dream_stale_memory', 'Memory changed while Dream was running.')
      }
      const b = {
        runId: i.runId,
        trigger: i.trigger,
        ...(i.model && { model: i.model }),
        ...(i.dream && { dream: i.dream }),
        ops: i.ops
      }
      const ev = IO.mkEv('consolidate', c, b, i.at ?? IO.nowIso())
      const state = this.commit(id, dir, [ev], prev, 1)
      return { seq: state.lastSeq, state }
    })
  revert = (id: string, dir: string, targetSeq: number, c: IO.MemoryCaller) =>
    this.withDisk(id, dir, (prev) => {
      if (c.authority !== 'owner') {
        IO.failMemory('authority_denied', 'Owner only revert.')
      }
      if (!prev.events.some((ev) => ev.seq === targetSeq)) {
        return { reverted: false, seq: prev.events.at(-1)?.seq ?? 0 }
      }
      if (L.foldLedger(prev.events).revertedSeqs.has(targetSeq)) {
        return { reverted: false, seq: prev.events.at(-1)?.seq ?? 0 }
      }
      const own: IO.MemoryCaller = { authority: 'owner', source: c.source ?? 'owner-settings' }
      const s = this.commit(id, dir, [IO.mkEv('revert', own, { targetSeq })], prev, 1)
      return { reverted: true, seq: s.lastSeq }
    })
  show = (id: string, dir: string, eid: string) =>
    this.run(id, dir, (s) => {
      const entry = s.entries.get(eid)
      if (!entry) {
        return null
      }
      const step = (cur: L.MemoryEntry, key: 'supersedes' | 'supersededBy') => {
        const list: L.MemoryEntry[] = [cur]
        const seen = new Set([cur.id])
        for (let x = cur; x[key] && !seen.has(x[key]!);) {
          const n = s.entries.get(x[key]!)
          if (!n) {
            break
          }
          seen.add((x = n).id)
          list.push(n)
        }
        return list
      }
      return { entry, lineage: step(step(entry, 'supersedes').at(-1)!, 'supersededBy') }
    })
  log = (id: string, dir: string, limit = 50) =>
    this.withDisk(id, dir, (prev) => prev.events.slice(-Math.max(1, limit)).toReversed())
  history = (id: string, dir: string): Promise<V.BotMemoryHistoryRow[]> =>
    this.run(id, dir, (s, prev) => {
      this.setUndone(id, s)
      return V.ledgerEventsToHistoryRows(prev.events)
    })
  /** Takes what the owner changed in MEMORY.md itself into the ledger. Throws, with the file as it was,
   *  when nothing tells what they changed. */
  reconcileIdleOwnerEdit = (id: string, dir: string) =>
    this.run(id, dir, (state, prev) => {
      const file = IO.checkMemoryFile(dir)
      if (file.status === 'unverifiable') {
        return IO.failMemory('memory_file_unverifiable', 'MEMORY.md cannot be checked for edits')
      }
      if (file.status === 'missing') {
        return { reconciled: 0 }
      }
      if (file.status === 'unchanged') {
        if (!file.shownIds) {
          // Written by an older version: note what it shows, so a later deletion can be told.
          IO.writeMat(dir, state)
        }
        return { reconciled: 0 }
      }
      const [seen, at] = [new Set<string>(), IO.nowIso()]
      const ops: L.LedgerEvent[] = []
      const own: IO.MemoryCaller = { authority: 'owner', source: 'owner-file-edit' }
      // A write cut short can leave the ledger ahead of the file.
      const current = file.lastSeq === state.lastSeq
      const rendered = current
        ? state
        : L.foldLedger(prev.events.filter(({ seq }) => seq <= file.lastSeq))
      for (const f of L.renderedMemoryFacts(file.disk)) {
        if (f.id) {
          seen.add(f.id)
        }
        if (L.containsMemorySecret(f.text) || f.text === DREAM_NOTE_LINE) {
          continue
        }
        if (!f.id) {
          ops.push(IO.factToAdd(f, 'owner', 'owner-file-edit', at))
          continue
        }
        const [now, then] = [state.entries.get(f.id), rendered.entries.get(f.id)]
        if (now && ![now, then].some((e) => e && L.isMemoryAsRendered(e, f))) {
          const text = L.normalizeMemoryText(f.text)
          ops.push(IO.mkEv('edit', own, { id: now.id, text }, at))
        }
      }
      // Only what the file is known to have shown can have been deleted from it.
      for (const sid of current ? (file.shownIds ?? []) : []) {
        if (!seen.has(sid)) {
          ops.push(IO.mkEv('forget', own, { id: sid, reason: 'owner-file-edit' }, at))
        }
      }
      if (ops.length) {
        this.commit(id, dir, ops, prev)
      } else {
        IO.writeMat(dir, state)
      }
      return { reconciled: ops.length }
    })
  handleTurnEndMemoryCheck = (id: string, dir: string) =>
    this.serialize(id, () => {
      const hint: string | null =
        IO.checkMemoryFile(dir).status === 'changed' ? L.BOT_MEMORY_SEED_INTRO : null
      if (hint) {
        IO.writeMat(dir, L.foldLedger(IO.readLedgerEvents(dir).events))
      }
      return { hint }
    })
}
