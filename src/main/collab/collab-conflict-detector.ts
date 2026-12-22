// Decides when a changed signal or proposal is worth asking the local model about, and checks the
// answer before anyone hears of it. With nobody else at work it costs nothing: no timer, no model.
import type { FoldedConsensus, ConsensusEntry } from '../../shared/collab/consensus-ledger'
import { activeConsensusForIndex, CONSENSUS_INDEX_CAP } from '../../shared/collab/consensus-render'
import type { WorkSignal } from '../../shared/collab/work-signal'
import {
  DEFAULT_BURST_DEBOUNCE_MS,
  PrivateCopilotBurstBuffer
} from '../people/private-copilot/private-copilot-burst-buffer'
import {
  isVerbatimQuote,
  type CollabEvaluator,
  type ConflictParticipant,
  type ConflictVerdict
} from '../people/private-copilot/private-copilot-conflict-evaluator'
import {
  DEFAULT_PRIVATE_COPILOT_LIMITS,
  PrivateCopilotRateWindow,
  type PrivateCopilotLimits
} from '../people/private-copilot/private-copilot-guards'
import { utcDayKey } from '../people/private-copilot/private-copilot-store'
import {
  consensusSide,
  isPairSettled,
  pairFingerprint,
  sideLabel,
  sideText,
  signalSide,
  type CollabSide
} from './collab-conflict-pairs'

const MAX_SIGNALS = 6
const EVALUATION_TIMEOUT_MS = 60_000

export type FoundConflict = {
  projectId: string
  question: string
  why: string
  boundary: string
  a: CollabSide
  b: CollabSide
  quoteA: string
  quoteB: string
  /** Recently written files of either side, split by whether the dispute touches them. */
  filesIn: string[]
  filesOut: string[]
}

export type CollabCheck = 'queued' | 'idle'
type Trigger = { kind: CollabSide['kind']; id: string }

export type CollabConflictDetectorDeps = {
  signalsOf: (projectId: string) => WorkSignal[]
  consensusOf: (projectId: string) => FoldedConsensus
  recentWritesOf: (paneKey: string) => readonly string[]
  evaluator: Pick<CollabEvaluator, 'judgeConflict'>
  onConflict: (conflict: FoundConflict) => void | Promise<void>
  /** `signal` belongs to the side whose words changed last. */
  onAdjacent: (signal: WorkSignal, note: string) => void
  now?: () => number
  debounceMs?: number
  limits?: Partial<PrivateCopilotLimits>
}

export class CollabConflictDetector {
  private readonly bursts: PrivateCopilotBurstBuffer<Trigger, string>
  private readonly rateWindow = new PrivateCopilotRateWindow()
  private readonly limits: PrivateCopilotLimits
  private readonly running = new Map<string, AbortController>()
  private daily = { day: '', total: 0, byProject: new Map<string, number>() }

  constructor(private readonly deps: CollabConflictDetectorDeps) {
    this.limits = { ...DEFAULT_PRIVATE_COPILOT_LIMITS, ...deps.limits }
    this.bursts = new PrivateCopilotBurstBuffer(
      Math.max(1, deps.debounceMs ?? DEFAULT_BURST_DEBOUNCE_MS),
      (projectId, triggers) => void this.evaluate(projectId, triggers),
      (trigger) => trigger.id
    )
  }

  signalSet(signal: WorkSignal): CollabCheck {
    const others = this.deps
      .signalsOf(signal.projectId)
      .some((other) => other.paneKey !== signal.paneKey)
    if (!others && this.activeConsensus(signal.projectId).length === 0) {
      return 'idle'
    }
    this.bursts.enqueue(signal.projectId, { kind: 'signal', id: signal.id })
    return 'queued'
  }

  proposed(projectId: string, entry: ConsensusEntry, byPaneKey: string | null): CollabCheck {
    if (!this.deps.signalsOf(projectId).some((signal) => signal.paneKey !== byPaneKey)) {
      return 'idle'
    }
    this.bursts.enqueue(projectId, { kind: 'consensus', id: entry.id })
    return 'queued'
  }

  dispose(): void {
    this.bursts.clearAll()
    this.running.forEach((controller) => controller.abort())
    this.running.clear()
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private activeConsensus(projectId: string): ConsensusEntry[] {
    return activeConsensusForIndex(this.deps.consensusOf(projectId), this.now()).slice(
      0,
      CONSENSUS_INDEX_CAP
    )
  }

  /** The current words of everyone involved; a trigger whose signal is gone is simply absent. */
  private sidesOf(projectId: string, triggers: readonly Trigger[]) {
    const triggered = new Set(triggers.map((trigger) => trigger.id))
    const signals = this.deps.signalsOf(projectId)
    const proposals = this.deps
      .consensusOf(projectId)
      .entries.filter((entry) => triggered.has(entry.id) && entry.state === 'proposed')
    const newestFirst = signals.toReversed()
    const keptSignals = [
      ...newestFirst.filter((signal) => triggered.has(signal.id)),
      ...newestFirst.filter((signal) => !triggered.has(signal.id))
    ].slice(0, MAX_SIGNALS)
    const all: CollabSide[] = [
      ...keptSignals.map(signalSide),
      ...proposals.map(consensusSide),
      ...this.activeConsensus(projectId).map(consensusSide)
    ]
    return { all, changed: all.filter((side) => triggered.has(side.id)) }
  }

  private async evaluate(projectId: string, triggers: readonly Trigger[]): Promise<void> {
    const folded = this.deps.consensusOf(projectId)
    const { all, changed } = this.sidesOf(projectId, triggers)
    const settled: { a: string; b: string }[] = []
    let open = 0
    for (const side of changed) {
      for (const other of all) {
        if (other.id === side.id) {
          continue
        }
        if (isPairSettled(folded, side, other)) {
          settled.push({ a: sideText(side), b: sideText(other) })
        } else {
          open += 1
        }
      }
    }
    if (open === 0) {
      return
    }
    if (this.running.has(projectId) || this.running.size >= this.limits.maxConcurrentGlobal) {
      // Not over a limit, only behind another check: look again once the burst window has passed.
      triggers.forEach((trigger) => this.bursts.enqueue(projectId, trigger))
      return
    }
    if (!this.admit(projectId)) {
      return
    }
    // Read once: the answer names files by their place in these lists.
    const participants = new Map(all.map((side) => [side.id, this.participant(side)]))
    const controller = new AbortController()
    this.running.set(projectId, controller)
    try {
      const verdict = await this.deps.evaluator.judgeConflict(
        {
          participants: [...participants.values()],
          changedIds: changed.map((side) => side.id),
          settled
        },
        AbortSignal.any([controller.signal, AbortSignal.timeout(EVALUATION_TIMEOUT_MS)])
      )
      if (verdict && !controller.signal.aborted) {
        await this.act(projectId, verdict, { all, changed, participants })
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        console.warn('[collab] conflict check skipped', error)
      }
    } finally {
      this.running.delete(projectId)
    }
  }

  private participant(side: CollabSide): ConflictParticipant {
    return {
      id: side.id,
      kind: side.kind,
      label: sideLabel(side),
      text: sideText(side),
      files: side.kind === 'signal' ? this.deps.recentWritesOf(side.signal.paneKey) : []
    }
  }

  private async act(
    projectId: string,
    verdict: ConflictVerdict,
    {
      all,
      changed,
      participants
    }: {
      all: readonly CollabSide[]
      changed: readonly CollabSide[]
      participants: ReadonlyMap<string, ConflictParticipant>
    }
  ): Promise<void> {
    if (verdict.verdict === 'none') {
      return
    }
    if (verdict.verdict === 'adjacent') {
      this.tellLatest(changed, verdict.note)
      return
    }
    const a = all.find((side) => side.id === verdict.partyA)
    const b = all.find((side) => side.id === verdict.partyB)
    const participantA = participants.get(verdict.partyA)
    const participantB = participants.get(verdict.partyB)
    if (!a || !b || !participantA || !participantB) {
      return
    }
    if (!changed.some((side) => side.id === a.id || side.id === b.id)) {
      return
    }
    if (
      !isVerbatimQuote(verdict.quoteA, participantA) ||
      !isVerbatimQuote(verdict.quoteB, participantB)
    ) {
      // A side misquoted is a side misread: never put words in front of the owner nobody wrote.
      this.tellLatest(changed, verdict.question)
      return
    }
    if (this.isStale(projectId, a, b) || isPairSettled(this.deps.consensusOf(projectId), a, b)) {
      return
    }
    const picked = new Set([
      ...participantA.files.filter((_file, index) => verdict.scopeA.includes(index)),
      ...participantB.files.filter((_file, index) => verdict.scopeB.includes(index))
    ])
    const seen = [...new Set([...participantA.files, ...participantB.files])]
    await this.deps.onConflict({
      projectId,
      question: verdict.question,
      why: verdict.why,
      boundary: verdict.boundary || verdict.question,
      a,
      b,
      quoteA: verdict.quoteA,
      quoteB: verdict.quoteB,
      filesIn: seen.filter((file) => picked.has(file)),
      filesOut: seen.filter((file) => !picked.has(file))
    })
  }

  /** The words moved on while the model was reading them; their own change queued a new check. */
  private isStale(projectId: string, a: CollabSide, b: CollabSide): boolean {
    const current = (side: CollabSide): CollabSide | null => {
      if (side.kind === 'signal') {
        const signal = this.deps.signalsOf(projectId).find((entry) => entry.id === side.id)
        return signal ? signalSide(signal) : null
      }
      const entry = this.deps.consensusOf(projectId).byId.get(side.id)
      return entry?.state === side.entry.state ? consensusSide(entry) : null
    }
    const [nowA, nowB] = [current(a), current(b)]
    return !nowA || !nowB || pairFingerprint(nowA, nowB) !== pairFingerprint(a, b)
  }

  private tellLatest(changed: readonly CollabSide[], note: string): void {
    const latest = changed.find((side) => side.kind === 'signal')
    if (latest?.kind === 'signal') {
      this.deps.onAdjacent(latest.signal, note)
    }
  }

  private admit(projectId: string): boolean {
    const now = this.now()
    const day = utcDayKey(now)
    if (this.daily.day !== day) {
      this.daily = { day, total: 0, byProject: new Map() }
    }
    const today = this.daily.byProject.get(projectId) ?? 0
    if (
      today >= this.limits.dailyMaxEvaluationsPerConversation ||
      this.daily.total >= this.limits.dailyMaxEvaluationsGlobal ||
      !this.rateWindow.canAdmit(projectId, now, this.limits)
    ) {
      return false
    }
    this.rateWindow.record(projectId, now)
    this.daily.total += 1
    this.daily.byProject.set(projectId, today + 1)
    return true
  }
}
