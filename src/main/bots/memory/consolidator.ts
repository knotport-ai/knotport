// Single Sleep-Time Consolidator gated by idle cooldown + Resource Governor headroom.
import * as fs from 'node:fs'
import { dirname, join } from 'node:path'
import * as L from '../../../shared/bot-memory/ledger'
import { type BotTidyUpSummary, TIDY_UP_HOURS } from '../../../shared/bot-memory/views'
import type { ResourceTelemetrySnapshot } from '../../../shared/orchestration/resource-telemetry'
import { classifyResourceTelemetry } from '../../runtime/orchestration/scheduler/concurrency-governor'
import * as S from './ledger-store'
import { readDreamReferences } from './dream-files'
import { type DreamTarget, mustBeAllowed, readyForDream } from './dream-ready'
import {
  collectDreamCandidates,
  dreamMemoryShown,
  dreamUnread,
  nextDreamBatch,
  planDreamLessons,
  type DreamAssessment,
  type DreamCandidate,
  type DreamSignal
} from './dream-lessons'

export const CONSOLIDATION_IDLE_MS = 1_200_000
export type ConsolidationState = Partial<
  Record<'lastNightRunAt' | 'addsSinceLastRun', number> & { lastDayRunDate: string }
>
type PropRes = { ops: L.ConsolidateOp[]; model?: string; replySha256?: string }
type PropIn = { active: readonly L.MemoryEntry[]; todayIso: string }
export type BoundedLlmProposer = (i: PropIn) => Promise<PropRes> | PropRes
type TrigIn = Record<
  'now' | 'lastActivityAt' | 'activeCount' | 'renderedBytes' | 'exactDupCount' | 'expiredFactCount',
  number
> & { telemetry?: ResourceTelemetrySnapshot; state: ConsolidationState; manual?: boolean }
type Trig = 'night' | 'day' | 'manual' | null

export function evaluateConsolidationTrigger(i: TrigIn) {
  const mk = (allowed: boolean, trigger: Trig, reason: string) => ({ allowed, trigger, reason })
  if (i.manual) {
    return mk(true, 'manual', 'manual')
  }
  const idle = i.now - i.lastActivityAt >= CONSOLIDATION_IDLE_MS
  const sig = classifyResourceTelemetry(i.telemetry, i.now)
  if (!idle || sig.state !== 'headroom') {
    return mk(false, null, idle ? `governor_${sig.state}` : 'not_idle')
  }
  const [dt, lastN] = [new Date(i.now), i.state.lastNightRunAt]
  const today = L.botMemoryDate(dt)
  const night = dt.getHours() >= TIDY_UP_HOURS.from && dt.getHours() < TIDY_UP_HOURS.until
  if (night && (!lastN || L.botMemoryDate(new Date(lastN)) !== today)) {
    return mk(true, 'night', 'nightly_window')
  }
  if (i.state.lastDayRunDate === today) {
    return mk(false, null, 'daytime_quota_used')
  }
  const over =
    i.activeCount > 150 ||
    i.renderedBytes > L.BOT_MEMORY_MAX_BYTES ||
    (i.state.addsSinceLastRun ?? 0) >= 15 ||
    i.exactDupCount >= 1 ||
    i.expiredFactCount >= 5
  return mk(over, over ? 'day' : null, over ? 'daytime_threshold' : 'below_threshold')
}

export function planDeterministicHygiene(active: readonly L.MemoryEntry[], todayIso: string) {
  const ops: L.ConsolidateOp[] = []
  const [dropped, groups] = [new Set<string>(), new Map<string, L.MemoryEntry[]>()]
  active.forEach((e) => {
    const k = L.normalizeMemoryText(e.text).toLowerCase()
    const g = groups.get(k) ?? groups.set(k, []).get(k)!
    g.push(e)
  })
  let [exactDupCount, expiredFactCount] = [0, 0]
  const cmp = (a: L.MemoryEntry, b: L.MemoryEntry) =>
    L.AUTHORITY_RANK[b.authority] - L.AUTHORITY_RANK[a.authority] ||
    a.createdAt.localeCompare(b.createdAt) ||
    a.id.localeCompare(b.id)
  for (const list of groups.values()) {
    const [keep, ...dups] = list.length > 1 ? list.toSorted(cmp) : []
    dups.forEach((d) => {
      ops.push({ op: 'merge', dropId: d.id, keepId: keep!.id })
      dropped.add(d.id)
      exactDupCount += 1
    })
  }
  for (const e of active.filter((x) => !dropped.has(x.id))) {
    const v =
      e.validAt === null ? L.anchorRelativeDate(e.text, e.createdAt.slice(0, 10)).validAt : null
    if (e.kind === 'fact' && e.validUntil && e.validUntil < todayIso) {
      ops.push({ op: 'archive', targetId: e.id, reason: 'expired' })
      expiredFactCount += 1
    } else if (v) {
      ops.push({ op: 'anchor-date', targetId: e.id, validAt: v })
    }
  }
  return { ops, exactDupCount, expiredFactCount }
}

export function validateProposedOps(
  proposed: readonly L.ConsolidateOp[],
  entries: ReadonlyMap<string, L.MemoryEntry>,
  targeted: ReadonlySet<string>
) {
  const accepted: L.ConsolidateOp[] = []
  const skipped: string[] = []
  const noteAppends: { noteRef: string; content: string }[] = []
  const seen = new Set(targeted)
  const ok = (tag: string, id: string, cond = true, ka?: L.MemoryAuthority) => {
    const e = entries.get(id)
    const prot = e && !L.canMutateMemory(e, 'bot') && !(ka && L.isOwnerAuthority(ka))
    if (!e || seen.has(e.id) || !cond || prot) {
      skipped.push(`${tag}:${id}:${prot ? 'owner_protected' : 'invalid'}`)
      return null
    }
    seen.add(e.id)
    return e
  }
  for (const op of proposed) {
    if (op.op === 'merge') {
      const k = entries.get(op.keepId)
      if (ok('merge', op.dropId, Boolean(k && k.id !== op.dropId), k?.authority)) {
        accepted.push(op)
      }
    } else if (op.op === 'archive' && ok('archive', op.targetId)) {
      accepted.push(op)
    } else if (
      op.op === 'supersede' &&
      ok('supersede', op.oldId, !L.containsMemorySecret(op.newText))
    ) {
      accepted.push({ ...op, newId: op.newId || S.generateMemoryId() })
    } else if (op.op === 'promote-to-note') {
      const t = ok(
        'promote',
        op.targetId,
        op.noteRef.startsWith('memory/notes/') && !L.containsMemorySecret(op.pointerText)
      )
      if (t) {
        accepted.push(op)
        noteAppends.push({
          noteRef: op.noteRef,
          content: `- ${t.createdAt.slice(0, 10)} ${t.text}\n`
        })
      }
    } else if (op.op === 'anchor-date' && entries.has(op.targetId) && !seen.has(op.targetId)) {
      accepted.push(op)
    }
  }
  return { accepted, skipped, noteAppends }
}

export async function runBotMemoryConsolidation(
  i: Record<'botId' | 'folder', string> & {
    store: S.BotMemoryLedgerStore
    trigger: 'night' | 'day' | 'manual'
    todayIso?: string
    dryRun?: boolean
    proposeOps?: BoundedLlmProposer
  }
) {
  const [startedAt, todayIso] = [Date.now(), i.todayIso ?? L.botMemoryDate(new Date())]
  let state = await i.store.ensureReady(i.botId, i.folder)
  const det = planDeterministicHygiene(state.active, todayIso)
  const idOf = (o: L.ConsolidateOp) =>
    o.op === 'merge' ? o.dropId : o.op === 'archive' ? o.targetId : ''
  const prop = i.proposeOps ? await i.proposeOps({ active: state.active, todayIso }) : null
  const val = prop
    ? validateProposedOps(prop.ops, state.entries, new Set(det.ops.map(idOf).filter(Boolean)))
    : { accepted: [], skipped: [], noteAppends: [] }
  const replySha256 = prop ? (prop.replySha256 ?? S.sha256Hex(JSON.stringify(prop.ops))) : undefined
  const ops = [...det.ops, ...val.accepted]
  const runId = `con_${todayIso.replace(/-/g, '')}_${S.generateMemoryId().slice(2)}`
  const filed = new Map<string, number>()
  ops.forEach(
    (o) => o.op === 'promote-to-note' && filed.set(o.noteRef, (filed.get(o.noteRef) ?? 0) + 1)
  )
  let seq: number | null = null
  if (!i.dryRun && ops.length) {
    for (const a of val.noteAppends) {
      const abs = join(i.folder, a.noteRef)
      fs.mkdirSync(dirname(abs), { recursive: true })
      const title = a.noteRef.replace(/^memory\/notes\/|\.md$/g, '')
      const head = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : `# ${title}\n\n`
      S.atomicWriteUtf8(i.folder, abs, `${head}${a.content}`)
    }
    const con = { runId, trigger: i.trigger, model: prop?.model, ops }
    const caller = { authority: 'bot' as const, source: `consolidator:${runId}` }
    const res = await i.store.commitConsolidation(i.botId, i.folder, con, caller)
    ;[seq, state] = [res.seq, res.state]
  }
  const sum = (op: L.ConsolidateOp['op']) => ops.filter((o) => o.op === op).length
  const summary: BotTidyUpSummary = {
    at: startedAt,
    tookMs: Date.now() - startedAt,
    chats: 0,
    rowId: seq !== null ? String(seq) : null,
    learned: [],
    replaced: ops.flatMap((o) => (o.op === 'supersede' ? [o.oldId] : [])),
    filed: [...filed].map(([topic, count]) => ({ topic, count })),
    moved: sum('archive'),
    merged: sum('merge'),
    ...(val.skipped.length && { skipped: val.skipped })
  }
  const plan = { ops, skipped: val.skipped, noteAppends: val.noteAppends, summary }
  const [committed, dryRun] = [seq !== null, Boolean(i.dryRun)]
  return { committed, dryRun, seq, runId, plan, summary, replySha256, state }
}

/** Learn and compact as a single ledger event. Empty checkpoints do not create History diffs. */
export async function runDreamConsolidation(
  input: DreamTarget & {
    through: number
    firstFrom: number
    trigger: 'manual' | 'night'
    gather: (window: { since: number; through: number }) => Promise<{
      signals: DreamSignal[]
      chats: number
      items: number
    }>
    assess?: (
      candidates: readonly DreamCandidate[],
      shown: readonly L.MemoryEntry[]
    ) => Promise<DreamAssessment[] | null>
  }
) {
  const { botId, folder, store, trigger, through } = input
  const started = Date.now()
  const runId = S.generateMemoryId()
  const commit = (
    ops: L.ConsolidateOp[],
    basedOn: number,
    dream: L.DreamCheckpoint & { chats: number; items: number }
  ) =>
    store.commitConsolidation(
      botId,
      folder,
      { runId, trigger, ops, basedOn, dream },
      { authority: 'bot', source: `dream:${runId}` }
    )
  let state = await readyForDream(input)
  if (state.dreamThrough === undefined) {
    // Written before anything can put the reading off: `firstFrom` moves with the clock, and what it
    // passed would never be read.
    const first = { through: input.firstFrom, chats: 0, items: 0 }
    state = (await commit([], state.lastSeq, first)).state
  }
  const references = readDreamReferences(folder)
  const since = state.dreamThrough ?? input.firstFrom
  const from: L.DreamCheckpoint = {
    through: since,
    ...(state.dreamWithin && { within: state.dreamWithin })
  }
  const { signals, chats, items } =
    through > since ? await input.gather({ since, through }) : { signals: [], chats: 0, items: 0 }
  const fresh = signals.filter((signal) => signal.at <= through && dreamUnread(signal, from))
  const det = planDeterministicHygiene(state.active, L.botMemoryDate(new Date(through)))
  const removed = new Set(
    det.ops.flatMap((o) => (o.op === 'merge' ? [o.dropId] : o.op === 'archive' ? [o.targetId] : []))
  )
  const active = state.active.filter((e) => !removed.has(e.id))
  const shown = dreamMemoryShown(active)
  const next = nextDreamBatch(collectDreamCandidates(fresh), from)
  const assessments = next.batch.length ? ((await input.assess?.(next.batch, shown)) ?? null) : []
  // Only an assessment can tell a lesson from chat. Without one the messages wait for the next Dream.
  const unread = assessments === null
  const reached = unread || through <= since ? from : (next.reached ?? { through })
  const learned = planDreamLessons(next.batch, { active, shown, references }, assessments ?? [])
  const ops = [...det.ops, ...learned]
  mustBeAllowed(input)
  const read = unread ? { chats: 0, items: 0 } : { chats, items }
  const seq =
    reached !== from || ops.length
      ? (await commit(ops, state.lastSeq, { ...reached, ...read })).seq
      : null
  const texts = new Map([...state.entries.values()].map((e) => [e.id, e.text]))
  learned.forEach((o) => texts.set(o.entry.id, o.entry.text))
  const replaced = learned.flatMap((o) => o.replaces.flatMap((id) => texts.get(id) ?? []))
  const summary: BotTidyUpSummary = {
    at: started,
    trigger,
    tookMs: Date.now() - started,
    chats: read.chats,
    rowId: ops.length && seq !== null ? String(seq) : null,
    learned: learned.map((o) => o.entry.text),
    replaced,
    filed: [],
    moved: det.ops.filter((o) => o.op === 'archive').length,
    merged: det.ops.filter((o) => o.op === 'merge').length
  }
  return {
    committed: summary.rowId !== null,
    seq: summary.rowId === null ? null : seq,
    summary,
    unread
  }
}
