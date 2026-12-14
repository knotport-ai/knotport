import { currentPairedOwnerExecution } from '../../../security/paired-owner-execution'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { getStructuredAgentSessionHost } from '../host/structured-agent-session-registry'
import { structuredAgentSessionImmediatePermission } from '../options/structured-agent-session-launch-permission'
import {
  forgetLocalOwnerQueueFact,
  LOCAL_OWNER_QUEUE_TTL_MS,
  persistLocalOwnerQueueFact,
  queueGithubScopeBinding,
  takeLocalOwnerQueueFact,
  type LocalOwnerQueueFact
} from '../../../security/local-owner-queue-facts'
import type { StructuredAgentSessionTargetSelection } from '../../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { isAgentSessionProviderSwitchReleased } from '../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch-release'
import {
  currentOrdinaryOwnerAuthority,
  ordinaryOwnerBuild,
  ordinaryOwnerToolMode,
  recordOrdinaryOwnerSend
} from '../../../security/ordinary-owner-execution'
import type { QueuedMessageRow } from '../../agent-session-journal/queued-messages/queued-message-table'
import { recordBotOwnerGithubSend } from '../../../security/github-bot-owner-turn'
import { permissionWithinQueuedCeiling } from '../options/structured-agent-session-queued-permission'
import {
  type QueuedOwnerIntent,
  ownerMailBinding,
  stillCurrent,
  ordinaryOwnerQueueBody,
  intents,
  cardKey,
  pickFingerprint,
  accountBinding,
  sameQueueAccount,
  matchesQueuedOwnerFact
} from './queued-owner-binding'
export {
  type QueuedOwnerIntent,
  ordinaryOwnerQueueBody,
  canRefreshOrdinaryOwnerQueueCard,
  bindOrdinaryOwnerQueuedDestination
} from './queued-owner-binding'

export async function rememberOrdinaryOwnerQueueCard(
  sessionId: string,
  messageId: string,
  epoch: string,
  fingerprint: string,
  authority: QueuedOwnerIntent,
  target?: StructuredAgentSessionTargetSelection,
  ceiling?: NonNullable<LocalOwnerQueueFact['ceiling']>
): Promise<void> {
  if (ordinaryOwnerBuild()) {
    const host = getStructuredAgentSessionHost()
    const record = host?.deps.store.getRecord(sessionId)
    const current = () =>
      currentOrdinaryOwnerAuthority(sessionId, () => {
        const live = host?.deps.store.getRecord(sessionId)
        return (
          !!record &&
          !!live &&
          host === getStructuredAgentSessionHost() &&
          live.provider === record.provider &&
          live.location.workspaceId === record.location.workspaceId &&
          live.location.executionHostId === LOCAL_EXECUTION_HOST_ID &&
          live.location.wslDistro === null &&
          live.providerSwitchedAtFence === record.providerSwitchedAtFence &&
          accountBinding(live) === accountBinding(record) &&
          stillCurrent(authority)
        )
      })
    const expiresAt = Date.now() + LOCAL_OWNER_QUEUE_TTL_MS
    // A delegated card is bound to live sessions. Never sign it as a human send.
    const recordFact =
      !authority.mailSource &&
      record &&
      current() &&
      (await persistLocalOwnerQueueFact(
        {
          sessionId,
          messageId,
          epoch,
          fingerprint,
          workspaceId: record.location.workspaceId,
          provider: record.provider,
          expiresAt,
          ceiling: ceiling ?? null,
          ...(authority.pairedOwner ? { pairedOwner: authority.pairedOwner } : {}),
          sourceAccount: {
            account: accountBinding(record),
            providerSwitchFence: record.providerSwitchedAtFence ?? null
          },
          ...(target
            ? {
                pick: {
                  target: pickFingerprint(sessionId, target)
                }
              }
            : {}),
          ...(authority.github && !target
            ? {
                githubBinding: queueGithubScopeBinding(
                  authority.github.botId,
                  authority.github.scope
                )
              }
            : {})
        },
        current,
        true
      ))
    // A successfully signed fact always uses the same checks in-process and after restart.
    if (recordFact || target || authority.pairedOwner) {
      return
    }
    if (record && current()) {
      intents.set(cardKey(sessionId, messageId), {
        ...authority,
        current,
        epoch,
        fingerprint,
        expiresAt,
        ceiling: ceiling ?? null
      })
    }
  }
}

export function forgetOrdinaryOwnerQueueCard(sessionId: string, messageId: string): void {
  intents.delete(cardKey(sessionId, messageId))
  forgetLocalOwnerQueueFact(sessionId, messageId)
}

/** The saved card is only provenance. Execution always revalidates and issues a fresh reservation. */
export async function admitOrdinaryOwnerQueueCard(
  sessionId: string,
  epoch: string,
  card: QueuedMessageRow | null | undefined,
  submissionId: string
): Promise<void> {
  if (
    !ordinaryOwnerBuild() ||
    !card ||
    card.state !== 'dispatched' ||
    card.consumedAs !== submissionId
  ) {
    return
  }
  const target = card.targetSelection
  const host = getStructuredAgentSessionHost()
  const pending = host?.deps.store.getRecord(sessionId)?.pendingProviderSwitch
  if (target && pending?.provider === target.agent && pending.forSubmission === submissionId) {
    return
  }

  const key = cardKey(sessionId, card.messageId)
  const intent = intents.peek(key)
  intents.delete(key)
  if (intent) {
    const current = () => {
      const record = host?.deps.store.getRecord(sessionId)
      const mode =
        record && host ? structuredAgentSessionImmediatePermission(host.deps, record) : null
      return (
        intent.expiresAt > Date.now() &&
        stillCurrent(intent) &&
        (!intent.ceiling ||
          (!!record &&
            !!mode &&
            permissionWithinQueuedCeiling(record.provider, mode, intent.ceiling) === mode))
      )
    }
    if (
      !target &&
      (intent.mailSource
        ? card.unattended === true &&
          !card.recovers &&
          !card.body.command &&
          !card.body.sentAs &&
          card.body.origin !== 'automation-run' &&
          !!card.body.from &&
          ownerMailBinding(sessionId, card.body) === intent.mailSource
        : ordinaryOwnerQueueBody(card)) &&
      intent.epoch === epoch &&
      intent.fingerprint === card.fingerprint &&
      intent.ceiling === (card.body.queuedPermissionCeiling ?? null) &&
      current()
    ) {
      recordOrdinaryOwnerSend(sessionId, submissionId, current)
      if (intent.github) {
        recordBotOwnerGithubSend(sessionId, submissionId, intent.github)
      }
    }
    return
  }
  if (card.unattended !== false) {
    return
  }
  const stored = await takeLocalOwnerQueueFact(sessionId, card.messageId)
  if (
    !host ||
    !stored ||
    !matchesQueuedOwnerFact(stored, sessionId, epoch, card) ||
    (target?.permissionMode !== undefined &&
      !ordinaryOwnerToolMode(target.agent, target.permissionMode, target.permissionMode))
  ) {
    return
  }

  const actualSwitch = target !== undefined && target.agent !== stored.provider
  const current = () => {
    const record = host.deps.store.getRecord(sessionId)
    if (
      host !== getStructuredAgentSessionHost() ||
      !record ||
      stored.expiresAt <= Date.now() ||
      !stored.signingKeyCurrent() ||
      (stored.pairedOwner && !currentPairedOwnerExecution(stored.pairedOwner)) ||
      record.location.workspaceId !== stored.workspaceId ||
      record.location.executionHostId !== LOCAL_EXECUTION_HOST_ID ||
      record.location.wslDistro !== null
    ) {
      return false
    }
    const effective = structuredAgentSessionImmediatePermission(host.deps, record)
    if (
      !ordinaryOwnerToolMode(record.provider, record.permissionMode, effective) ||
      (stored.ceiling &&
        (!effective ||
          permissionWithinQueuedCeiling(record.provider, effective, stored.ceiling) !== effective))
    ) {
      return false
    }
    if (!actualSwitch) {
      return !stored.pick?.destination && sameQueueAccount(stored, record)
    }
    const destination = stored.pick?.destination
    return Boolean(
      (host.deps.isProviderSwitchReleased?.() ?? isAgentSessionProviderSwitchReleased()) &&
      destination?.submissionId === submissionId &&
      record.provider === target.agent &&
      record.providerSwitchedAtFence === destination.switchFence &&
      accountBinding(record) === destination.account
    )
  }
  if (currentOrdinaryOwnerAuthority(sessionId, current)) {
    recordOrdinaryOwnerSend(sessionId, submissionId, current, undefined, stored.githubBinding)
  }
}
