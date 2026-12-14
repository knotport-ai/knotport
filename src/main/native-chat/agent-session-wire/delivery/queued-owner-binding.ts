import {
  currentPairedOwnerExecution,
  type PairedOwnerExecutionProof
} from '../../../security/paired-owner-execution'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { getStructuredAgentSessionHost } from '../host/structured-agent-session-registry'
import {
  persistLocalOwnerQueueFact,
  readLocalOwnerQueueFact,
  type LocalOwnerQueueFact
} from '../../../security/local-owner-queue-facts'
import { agentSessionAccountFingerprint } from '../../../../shared/agent-session/lifecycle/accounts/agent-session-account-fingerprint'
import { nextAgentSessionFence } from '../../../../shared/agent-session/lifecycle/leases/agent-session-next-fence'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { StructuredAgentSessionTargetSelection } from '../../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { structuredAgentSessionPayloadFingerprint } from '../../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import {
  currentOrdinaryOwnerAuthority,
  ordinaryOwnerBuild
} from '../../../security/ordinary-owner-execution'
import type { QueuedMessageRow } from '../../agent-session-journal/queued-messages/queued-message-table'
import type { BotOwnerGithubIntent } from '../../../security/github-bot-owner-turn'
import { BoundedMap } from '../../../../shared/collections/bounded-map'

// The regular send fingerprint deliberately excludes sender metadata. A queued
// delegation must still name precisely the same mail and carry the original text.
export function ownerMailBinding(sessionId: string, body: QueuedMessageRow['body']) {
  return structuredAgentSessionPayloadFingerprint({
    method: 'queued-owner-mail',
    sessionId,
    fields: { from: body.from, blocks: body.blocks }
  })
}

export type QueuedOwnerIntent = {
  current: () => boolean
  mailSource?: string
  github?: BotOwnerGithubIntent
  pairedOwner?: PairedOwnerExecutionProof
}

export function stillCurrent(authority: QueuedOwnerIntent): boolean {
  try {
    return authority.current()
  } catch {
    return false
  }
}

type Intent = QueuedOwnerIntent & {
  epoch: string
  fingerprint: string
  expiresAt: number
  ceiling: LocalOwnerQueueFact['ceiling']
}

export function ordinaryOwnerQueueBody(
  card: QueuedMessageRow,
  pairedOwner?: PairedOwnerExecutionProof
): boolean {
  const typist = card.body.typedBy
  return (
    card.unattended === false &&
    !card.recovers &&
    !card.body.itemOwner &&
    card.body.origin !== 'automation-run' &&
    !card.body.from &&
    (!card.body.command || (card.body.command.name === 'compact' && !card.body.command.idle)) &&
    !card.body.sentAs &&
    (pairedOwner
      ? typist?.by === 'device' &&
        typist.deviceId === pairedOwner.deviceId &&
        currentPairedOwnerExecution(pairedOwner)
      : typist?.by === 'host')
  )
}

export const intents = new BoundedMap<string, Intent>({ maxEntries: 1_024 })

export function cardKey(sessionId: string, messageId: string): string {
  return JSON.stringify([sessionId, messageId])
}

export function pickFingerprint(
  sessionId: string,
  target: StructuredAgentSessionTargetSelection
): string {
  return structuredAgentSessionPayloadFingerprint({
    method: 'queued-owner-pick',
    sessionId,
    fields: { target }
  })
}

export function accountBinding(
  record: Pick<AgentSessionRecord, 'provider' | 'accountHome' | 'location'>
) {
  return agentSessionAccountFingerprint(
    record.provider,
    record.accountHome,
    record.location.wslDistro
  )
}

export function sameQueueAccount(fact: LocalOwnerQueueFact, record: AgentSessionRecord): boolean {
  const account = fact.sourceAccount
  return (
    record.provider === fact.provider &&
    record.location.workspaceId === fact.workspaceId &&
    record.location.executionHostId === LOCAL_EXECUTION_HOST_ID &&
    record.location.wslDistro === null &&
    account?.account === accountBinding(record) &&
    account.providerSwitchFence === (record.providerSwitchedAtFence ?? null)
  )
}

export function matchesQueuedOwnerFact(
  fact: LocalOwnerQueueFact,
  sessionId: string,
  epoch: string,
  card: QueuedMessageRow
): boolean {
  const pick = card.targetSelection
  return (
    fact.epoch === epoch &&
    fact.fingerprint === card.fingerprint &&
    fact.ceiling === (card.body.queuedPermissionCeiling ?? null) &&
    ordinaryOwnerQueueBody(card, fact.pairedOwner) &&
    (pick ? fact.pick?.target === pickFingerprint(sessionId, pick) : !fact.pick)
  )
}

/** Edit and Send now may refresh the untouched card only while its original owner fact is valid. */
export async function canRefreshOrdinaryOwnerQueueCard(
  sessionId: string,
  epoch: string,
  card: QueuedMessageRow
): Promise<boolean> {
  // A desktop card may have only a process-local proof. Use the same authority on
  // explicit Send as on automatic delivery, without trusting a stamp after a restart.
  const live = intents.peek(cardKey(sessionId, card.messageId))
  if (live) {
    return (
      !live.mailSource &&
      !live.pairedOwner &&
      !card.targetSelection &&
      ordinaryOwnerQueueBody(card) &&
      live.epoch === epoch &&
      live.fingerprint === card.fingerprint &&
      live.ceiling === (card.body.queuedPermissionCeiling ?? null) &&
      live.expiresAt > Date.now() &&
      currentOrdinaryOwnerAuthority(sessionId, live.current)
    )
  }
  const fact = await readLocalOwnerQueueFact(sessionId, card.messageId)
  const record = getStructuredAgentSessionHost()?.deps.store.getRecord(sessionId)
  return Boolean(
    fact &&
    record &&
    matchesQueuedOwnerFact(fact, sessionId, epoch, card) &&
    sameQueueAccount(fact, record) &&
    currentOrdinaryOwnerAuthority(sessionId, fact.signingKeyCurrent)
  )
}

/** The delivery host, after resolving the target's account, binds that exact pending switch. */
export async function bindOrdinaryOwnerQueuedDestination(
  record: AgentSessionRecord,
  epoch: string,
  card: QueuedMessageRow,
  pending: NonNullable<AgentSessionRecord['pendingProviderSwitch']>
): Promise<void> {
  if (
    !ordinaryOwnerBuild() ||
    pending.provider === record.provider ||
    !pending.forSubmission ||
    card.state !== 'dispatched' ||
    card.consumedAs !== pending.forSubmission ||
    card.targetSelection?.agent !== pending.provider ||
    pending.fromProvider !== record.provider
  ) {
    return
  }
  const fact = await readLocalOwnerQueueFact(record.sessionId, card.messageId)
  if (
    !fact?.pick ||
    !matchesQueuedOwnerFact(fact, record.sessionId, epoch, card) ||
    !sameQueueAccount(fact, record)
  ) {
    return
  }
  await persistLocalOwnerQueueFact(
    {
      ...fact,
      pick: {
        ...fact.pick,
        destination: {
          submissionId: pending.forSubmission,
          account: agentSessionAccountFingerprint(pending.provider, pending.accountHome, null),
          switchFence: nextAgentSessionFence(record.lease)
        }
      }
    },
    () => {
      const live = getStructuredAgentSessionHost()?.deps.store.getRecord(record.sessionId)
      const next = live?.pendingProviderSwitch
      return (
        currentOrdinaryOwnerAuthority(record.sessionId, fact.signingKeyCurrent) &&
        Boolean(
          live &&
          next &&
          next.requestedAt === pending.requestedAt &&
          next.forSubmission === pending.forSubmission &&
          next.provider === pending.provider &&
          agentSessionAccountFingerprint(next.provider, next.accountHome, null) ===
            agentSessionAccountFingerprint(pending.provider, pending.accountHome, null) &&
          sameQueueAccount(fact, live) &&
          (!fact.pairedOwner || currentPairedOwnerExecution(fact.pairedOwner))
        )
      )
    },
    false
  )
}
