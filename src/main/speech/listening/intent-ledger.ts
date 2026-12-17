import { randomUUID } from 'node:crypto'
import {
  listeningLimits,
  type ListeningContext,
  type ListeningDecision,
  type ListeningCommit
} from '../../../shared/speech/listening'
import type { listeningTrace } from './trace'

type Proposal = ListeningCommit & { delegated: boolean; timestamp: number }
export function createIntentLedger(trace: ReturnType<typeof listeningTrace>) {
  let evaluatedOffset = 0
  let actedOffset = 0
  const classified = new Set<number>()
  const intents = new Map<string, Proposal>()
  const evidence = new Map<number, string>()
  function apply(
    decision: ListeningDecision,
    input: ListeningContext,
    offset: number
  ): ListeningCommit | undefined {
    trace('parsed', { action: decision.action })

    if (!('evidence' in decision)) {
      throw new Error('Missing classification')
    }
    const [start, end] = decision.evidence
    if (
      end !== offset ||
      start < input.transcript[0]!.offset! ||
      input.transcript.filter((item) => item.offset! >= start && item.offset! <= end).length !==
        end - start + 1
    ) {
      throw new Error('Invalid evidence')
    }
    if (decision.action === 'wait' || decision.action === 'ignore') {
      return
    }
    let id = decision.priorIntentId
    for (let i = start; i <= end; i++) {
      const linked = evidence.get(i)
      if (linked && id && linked !== id) {
        throw new Error('Ambiguous evidence')
      }
      id ??= linked
    }
    const now = Date.now()
    if (!id && decision.action === 'propose' && !decision.tip?.direct) {
      const repeated = [...intents.values()].findLast(
        (item) =>
          item.tip &&
          now - item.timestamp < 30000 &&
          ((decision.tip?.topic && decision.tip.topic === item.tip.topic) ||
            (decision.tip?.draft &&
              decision.tip.draft === item.tip.draft &&
              decision.tip.task === item.tip.task))
      )
      if (repeated) {
        evidence.set(offset, repeated.intentId)
        trace('idempotency-hit')
        return
      }
    }
    const prior = id ? intents.get(id) : undefined
    if (id && !prior) {
      throw new Error('Unknown intent')
    }
    const intentId = id ?? randomUUID()
    const tip = decision.tip && { ...decision.tip }
    // A proposed scope is private. Only the owner's review click may create an Item.
    if (tip && decision.action !== 'propose' && decision.action !== 'refine') {
      delete tip.task
    }
    if (prior?.delegated && tip?.task && tip.task === prior.tip?.task) {
      delete tip.task
    }
    if (decision.action === 'cancel-proposal' && (!prior?.tip || prior.delegated)) {
      return
    }
    if (prior && JSON.stringify(prior.tip) === JSON.stringify(tip)) {
      trace('idempotency-hit')
      evidence.set(offset, intentId)
      return
    }
    const action = prior && decision.action === 'propose' ? 'refine' : decision.action
    const commit = { intentId, action, version: (prior?.version ?? 0) + 1, tip }
    intents.delete(intentId)
    intents.set(intentId, { ...commit, timestamp: now, delegated: prior?.delegated ?? false })
    for (let i = start; i <= end; i++) {
      evidence.set(i, intentId)
    }
    actedOffset = Math.max(actedOffset, offset)
    return commit
  }
  function advance(offset: number): void {
    classified.add(offset)
    while (classified.delete(evaluatedOffset + 1)) {
      evaluatedOffset++
    }
    for (const key of evidence.keys()) {
      if (key < evaluatedOffset - listeningLimits.finals) {
        evidence.delete(key)
      }
    }
  }

  return {
    apply,
    advance,
    intents,
    get offsets() {
      return { evaluatedOffset, actedOffset }
    },
    clear() {
      evidence.clear()
      intents.clear()
      classified.clear()
    }
  }
}
