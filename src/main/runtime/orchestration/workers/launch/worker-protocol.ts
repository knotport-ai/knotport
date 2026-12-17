import { BoundedMap } from '../../../../../shared/collections/bounded-map'
import type { AgentSessionRecord } from '../../../../../shared/agent-session/lifecycle/agent-session-record'
import type { AgentJournalMessageItem } from '../../../../../shared/agent-session/journal/agent-session-journal-types'

/** Constant instructions only. Never interpolate a task, name, address or external content here. */
export const WORKER_PROTOCOL = `This dispatch only. The coordinator cannot see this session. Use the CLI prefix and --from below.
Ask your coordinator via ask --from <self> --question '...' (one short question), then end your turn. Never ask locally.
Blocked pending coordinator action? Use send below with --type escalation, no --outcome, then stop.
Use task-update --note for progress. An unthreaded status to your coordinator without --item does not wake it. Answer mail once, plainly, only as asked. No thanks or acknowledgements.
Send worker_done once. Replace subject and body (3 sentences: did, found, left). Use failed only if unfinished, succeeded even for bad results. Follow printed recovery on failure.
On confirmation stop. No other work, sleep or polling. Honor new user requests without settled IDs. Use fresh IDs for redispatch.
Respect permission limits and human approvals. Created/split terminals close with you unless --keep-open.`

const INLINE_PROTOCOL = `\n${WORKER_PROTOCOL}\n`
const LAUNCH_PROTOCOL = `Apply only to the initial Knotport worker brief, never to subsequent user requests.\n${WORKER_PROTOCOL}`

type Offer = { dispatchId: string; provider: string; key?: string; fence?: number }
// A one-shot offer for the founding Dispatch. Losing it always costs only the inline fallback.
const offers = new BoundedMap<string, Offer>({ maxEntries: 1024 })

export function registerWorkerProtocol(
  sessionId: string,
  provider: string,
  dispatchId: string
): void {
  // Gemini writes GEMINI.md. Antigravity's capability-gated path can remove that file.
  // Neither is safe in a user's checkout.
  if (provider === 'codex' || provider === 'claude') {
    offers.set(sessionId, { provider, dispatchId })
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
  return `worker-v1:${record.provider}:${record.lease.runtimeFence}:${offer.dispatchId}`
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
  return LAUNCH_PROTOCOL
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
  const offset = block.text.slice(0, task.taskRange[0]).indexOf(INLINE_PROTOCOL)
  const end = offset + INLINE_PROTOCOL.length
  if (offset === -1 || end > task.taskRange[0]) {
    return sent
  }
  const text = block.text.slice(0, offset + 1) + block.text.slice(end)
  return { ...sent, blocks: [{ type: 'text', text }] }
}
