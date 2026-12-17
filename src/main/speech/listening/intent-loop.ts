import { createIntentLedger } from './intent-ledger'
import {
  listeningLimits,
  type ListeningContext,
  type ListeningDecision,
  type ListeningHistory,
  type ListeningLoopEvent,
  type ListeningCommit,
  type ListeningStage
} from '../../../shared/speech/listening'
import {
  speechSegmentKey,
  type ListeningUtterance
} from '../../../shared/speech/listening-protocol'
import { SOURCE_CONTROL_GENERATION_TIMEOUT_MS } from '../../text-generation/execution/source-control-generation-limits'
import type { Evaluate } from './evaluator'
import type { listeningTrace } from './trace'

type Entry = ListeningContext['transcript'][number] & { offset: number }
type Final = { entry: Entry; heard: number; decision?: ListeningDecision; transcript: Entry[] }
type Options = {
  provisional: boolean
  evaluate: Evaluate
  emit: (event: ListeningLoopEvent) => void
  trace: ReturnType<typeof listeningTrace>
}

// One capture run. A failed classification leaves a hole, never a watermark
// past unseen speech. Work execution has no place in this queue.
export function createIntentLoop({ evaluate, emit, trace, provisional }: Options) {
  let cursor = 0
  const ledger = createIntentLedger(trace)
  const pending: Final[] = []
  const failed: Final[] = []
  const recent: Entry[] = []
  const revisions = new Map<string, number>()
  let history: ListeningHistory = { userMessages: [], delegated: [] }
  let disposed = false
  let final: AbortController | undefined
  let preview: AbortController | undefined
  let prepared: { key: string; entry: Entry; decision: ListeningDecision } | undefined
  let epoch = 0
  const stage = (stage: ListeningStage, commit?: ListeningCommit): void => {
    if (!disposed) {
      emit({ kind: 'intent', stage, commit })
    }
  }
  function invalidate(): void {
    if (preview) {
      preview.abort()
      trace('preview-drop')
    }
    prepared = undefined
    preview = undefined
  }
  function context(entry: Entry, heard: number, partial = false): ListeningContext {
    const since = Date.now() - listeningLimits.windowMs
    const transcript = recent.filter(
      (item) => item.offset < entry.offset && item.timestamp >= since
    )
    return {
      transcript: [...transcript, entry].slice(-listeningLimits.finals),
      newCount: 1,
      queueMs: Math.max(0, Math.round(performance.now() - heard)),
      ...(partial ? { provisional: true } : {}),
      canCreate: true,
      userMessages: history.userMessages.filter((message) => message.timestamp >= since),
      suggestions: [...ledger.intents.values()]
        .slice(-listeningLimits.suggestions)
        .flatMap(({ intentId, tip, delegated }) =>
          tip
            ? [
                {
                  id: intentId,
                  reason: tip.reason,
                  draft: tip.draft,
                  task: tip.task,
                  editable: !delegated,
                  delegated
                }
              ]
            : []
        )
    }
  }
  async function drain(): Promise<void> {
    if (disposed || final) {
      return
    }
    const job = pending.shift()
    if (!job) {
      return
    }
    const { entry, heard } = job
    const input = { ...context(entry, heard), transcript: job.transcript }
    const controller = new AbortController()
    final = controller
    const started = performance.now()
    const delayed = setTimeout(() => stage('delayed'), 2000)
    const timeout = setTimeout(
      () => controller.abort('timeout'),
      SOURCE_CONTROL_GENERATION_TIMEOUT_MS + 5000
    )
    const interruption = Promise.withResolvers<never>()
    const abort = () => interruption.reject(new Error('Evaluation interrupted'))
    controller.signal.addEventListener('abort', abort, { once: true })
    stage('evaluating')
    let outcome: ListeningStage = 'unavailable'
    let commit: ListeningCommit | undefined
    try {
      const decision =
        job.decision ??
        (await Promise.race([
          evaluate(input, controller.signal, heard, (replyPreview) => {
            if (!disposed && final === controller && !controller.signal.aborted) {
              emit({
                kind: 'intent',
                stage: performance.now() - started >= 2000 ? 'delayed' : 'evaluating',
                replyPreview
              })
            }
          }),
          interruption.promise
        ]))
      controller.signal.throwIfAborted()
      if (decision.action === 'timeout') {
        outcome = 'timeout'
      }
      commit = ledger.apply(decision, input, entry.offset)
      ledger.advance(entry.offset)
      outcome = commit ? 'accepted' : 'skip'
    } catch {
      if (controller.signal.aborted && controller.signal.reason !== 'timeout') {
        // An explicit cancellation classifies the turn as ignored. Do not
        // include its text as rolling context in a later request.
        const index = recent.indexOf(entry)
        if (index !== -1) {
          recent.splice(index, 1)
        }
        for (const queued of [...pending, ...failed]) {
          queued.transcript = queued.transcript.filter((item) => item !== entry)
        }
        ledger.advance(entry.offset)
        outcome = 'canceled'
      } else {
        if (controller.signal.reason === 'timeout') {
          outcome = 'timeout'
        }
        failed.push({ entry, heard, transcript: job.transcript })
      }
    } finally {
      controller.signal.removeEventListener('abort', abort)
      clearTimeout(delayed)
      clearTimeout(timeout)
      final = undefined
      if (!disposed) {
        stage(failed.length && outcome !== 'timeout' ? 'unavailable' : outcome, commit)
        void drain()
      }
    }
  }
  function hear(speech: ListeningUtterance): void {
    if (disposed || (speech.epoch ?? 0) < epoch) {
      return
    }
    if ((speech.epoch ?? 0) > epoch) {
      epoch = speech.epoch!
      revisions.clear()
      invalidate()
    }
    const key = speechSegmentKey(speech)
    if (speech.revision <= (revisions.get(key) ?? 0)) {
      return
    }
    revisions.set(key, speech.final ? Infinity : speech.revision)
    const candidate = prepared
    invalidate()
    const source = speech.roomMic ? 'room-mic' : speech.speaker
    const normalized = speech.text.trim().replace(/\s+/g, ' ')
    const text = normalized.slice(-listeningLimits.text)
    if (!text || source === 'unassigned' || speech.evidence?.echo) {
      return
    }
    const entry: Entry = { text, source, timestamp: Date.now(), offset: cursor + 1 }
    if (speech.evidence) {
      entry.evidence = speech.evidence
      if (speech.evidence.overlapFraction > 0) {
        entry.uncertain = true
      }
    }
    const heard = performance.now()
    if (!speech.final) {
      if (!provisional || final || failed.length) {
        return
      }
      stage('provisional')
      const controller = new AbortController()
      preview = controller
      const timer = setTimeout(() => controller.abort(), 5000)
      controller.signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
      void evaluate(context(entry, heard, true), controller.signal, heard)
        .then((decision) => {
          if (!controller.signal.aborted && 'evidence' in decision) {
            prepared = { key, entry, decision }
          }
        })
        .catch(() => undefined)
        .finally(() => {
          clearTimeout(timer)
          if (preview === controller) {
            preview = undefined
          }
        })
      return
    }
    cursor++
    const job: Final = {
      entry,
      heard,
      transcript: [
        ...recent.filter((item) => entry.timestamp - item.timestamp <= listeningLimits.windowMs),
        entry
      ].slice(-listeningLimits.finals)
    }
    if (
      candidate?.key === key &&
      candidate.entry.text === normalized &&
      candidate.entry.offset === cursor &&
      candidate.entry.source === source &&
      !entry.uncertain &&
      !candidate.entry.uncertain &&
      candidate.decision.action !== 'wait'
    ) {
      job.decision = candidate.decision
      trace('confirmed', { finalToDispatchMs: Math.round(performance.now() - heard) })
    }
    pending.push(job)
    recent.push(entry)
    if (recent.length > listeningLimits.finals) {
      recent.shift()
    }
    if (!final) {
      stage('heard')
    }
    void drain()
  }
  return {
    hear,
    invalidate,
    history(next: ListeningHistory) {
      invalidate()
      history = next
      for (const id of next.delegated) {
        const item = ledger.intents.get(id)
        if (item) {
          item.delegated = true
        }
      }
    },
    get offsets() {
      return { cursor, ...ledger.offsets }
    },
    retry() {
      if (!failed.length) {
        return
      }
      invalidate()
      pending.unshift(...failed.splice(0).sort((a, b) => a.entry.offset - b.entry.offset))
      void drain()
    },
    cancel() {
      invalidate()
      final?.abort()
    },
    dispose() {
      disposed = true
      invalidate()
      final?.abort()
      pending.length = failed.length = recent.length = 0
      ledger.clear()
      revisions.clear()
    }
  }
}
