import { BoundedMap } from '../../../../../shared/collections/bounded-map'
import type { AgentSessionRecord } from '../../../../../shared/agent-session/lifecycle/agent-session-record'
import type { AgentJournalMessageItem } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import type { HarnessProfile as Profile } from '../../../../../shared/harness/harness-profile'
import { workerProtocol } from './worker-protocol-text'

type Offer = {
  dispatchId: string
  provider: string
  profile: Profile
  key?: string
  fence?: number
}
// A one-shot offer for the founding Dispatch. Losing it always costs only the inline fallback.
const offers = new BoundedMap<string, Offer>({ maxEntries: 1024 })

export function registerWorkerProtocol(
  sessionId: string,
  provider: string,
  dispatchId: string,
  harnessProfile?: Profile | null
): void {
  // Gemini writes GEMINI.md. Antigravity's capability-gated path can remove that file.
  // Neither is safe in a user's checkout.
  if (provider === 'codex' || provider === 'claude') {
    offers.set(sessionId, { provider, dispatchId, profile: harnessProfile ?? 'guided' })
  }
}

export function forgetWorkerProtocol(sessionId: string): void {
  offers.delete(sessionId)
}

type Launch = Pick<
  AgentSessionRecord,
  | 'sessionId'
  | 'provider'
  | 'lease'
  | 'providerHandleChain'
  | 'forkedFrom'
  | 'rewind'
  | 'providerContextBoundary'
>

function launchKey(record: Launch, offer: Offer): string {
  // Guided keeps its pre-profile key; another profile's protocol text gets its own.
  const version = offer.profile === 'guided' ? 'worker-v1' : `worker-v1-${offer.profile}`
  return `${version}:${record.provider}:${record.lease.runtimeFence}:${offer.dispatchId}`
}

export function workerLaunchInstructions(record: Launch): string | null {
  const offer = offers.peek(record.sessionId)
  if (!offer) {
    return null
  }
  if (
    offer.key ||
    offer.provider !== record.provider ||
    record.providerHandleChain.length ||
    record.forkedFrom ||
    record.rewind ||
    record.providerContextBoundary
  ) {
    forgetWorkerProtocol(record.sessionId)
    return null
  }
  offer.key = launchKey(record, offer)
  offer.fence = record.lease.runtimeFence
  return `Apply only to the initial Knotport worker brief, never to subsequent user requests.\n${workerProtocol(offer.profile)}`
}

// The host persists this receipt only on a confirmed new provider handle.
export function workerLaunchedInstructions(
  sessionId: string
): { key: string; rebuilt: boolean } | null {
  const key = offers.peek(sessionId)?.key
  return key ? { key, rebuilt: false } : null
}

/** Strip only the known constant at final handover. Journal, retries and replay keep the full brief. */
export function firstWorkerTurn(
  record: Launch & Pick<AgentSessionRecord, 'instructionsKey'>,
  sent: AgentJournalMessageItem
): AgentJournalMessageItem {
  const offer = offers.peek(record.sessionId)
  if (!offer) {
    return sent
  }
  forgetWorkerProtocol(record.sessionId)
  const task = sent.from?.orchestration
  const block = sent.blocks[0]
  if (
    !offer.key ||
    record.instructionsKey !== offer.key ||
    record.provider !== offer.provider ||
    record.lease.runtimeFence !== offer.fence ||
    record.lease.claimStatus !== 'live' ||
    record.rewind ||
    record.providerContextBoundary ||
    record.providerHandleChain.length !== 1 ||
    record.providerHandleChain[0]?.origin !== 'created' ||
    record.providerHandleChain[0].replaces ||
    record.providerHandleChain[0].mintedAtFence !== record.lease.runtimeFence ||
    task?.message !== 'task' ||
    task.protocolVersion !== 1 ||
    task.dispatchId !== offer.dispatchId ||
    !task.taskRange ||
    sent.blocks.length !== 1 ||
    block?.type !== 'text' ||
    block.text.length !== task.taskRange[1]
  ) {
    return sent
  }
  // Only strip the host-owned line before the task, without copying or searching its body.
  const inline = `\n${workerProtocol(offer.profile)}\n`
  const offset = block.text.slice(0, task.taskRange[0]).indexOf(inline)
  const end = offset + inline.length
  if (offset === -1 || end > task.taskRange[0]) {
    return sent
  }
  const text = block.text.slice(0, offset + 1) + block.text.slice(end)
  return { ...sent, blocks: [{ type: 'text', text }] }
}
