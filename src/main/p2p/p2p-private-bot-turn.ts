import { randomUUID } from 'node:crypto'
import type { Bot } from '../../shared/bot-types'
import { resolveDeliverableBotReply } from '../../shared/bot-quiet-result'
import { parseP2pEndpointId, type P2pEndpointId } from '../../shared/p2p/p2p-endpoint'
import { formatSanitizedBotFailureReply } from '../bots/shared-groups/shared-group-bot-runner'
import {
  assertConfinedBotAgentSupported,
  sharedTurnModelPlan
} from '../bots/shared-groups/non-owner-confinement-enforcement'
import { executeBotTurnWithFailover } from '../bots/bot-turn-failover'
import type { BotTurnCallbacks } from '../bots/shared-groups/shared-group-bot-runner-types'
import { sanitizeStepLabel } from '../bots/shared-groups/step-label-sanitizer'
import { sanitizeExternalBotReply } from '../bots/shared-groups/outbound-reply-sanitizer'
import {
  buildBotAvatarDescriptor,
  preparePrivateBotTurnContext,
  resolveOwnerPrivateMemoryScope
} from './p2p-private-bot-context'
import {
  createPrivateBotStatusEmitter,
  deliverPrivateBotReply,
  gatePrivateBotNonOwnerTurn,
  type P2pPrivateBotRunnerDeps
} from './p2p-private-bot-gate'

const DEFAULT_STEP_THROTTLE_MS = 800

export type PrivateBotTurn = {
  peerEndpointId: P2pEndpointId
  bot: Bot
  triggerMessageId: string
  triggerBody: string
  threadId?: string
  isOwnerRequest: boolean
  reauthorize?: () => Promise<boolean>
  subscribeGrantChanges?: (listener: () => void) => () => void
}

function watchScopedRunAuthorization(
  reauthorize: () => Promise<boolean>,
  controller: AbortController,
  subscribe?: (listener: () => void) => () => void
) {
  let waiting: NodeJS.Timeout | undefined
  let generation = 0
  const schedule = (delayMs: number): void => {
    clearTimeout(waiting)
    const current = ++generation
    waiting = setTimeout(() => {
      if (controller.signal.aborted) {
        return
      }
      void reauthorize()
        .catch(() => false)
        .then((allowed) => {
          if (current !== generation || controller.signal.aborted) {
            return
          }
          if (allowed) {
            schedule(Math.max(3000, Math.min(delayMs * 2, 12_000)))
          } else {
            controller.abort()
          }
        })
    }, delayMs)
    waiting.unref()
  }
  const unsubscribe = subscribe?.(() => schedule(0))
  schedule(3000)
  return (): void => {
    generation += 1
    unsubscribe?.()
    clearTimeout(waiting)
  }
}

export async function runPrivateBotTurn(
  deps: P2pPrivateBotRunnerDeps,
  activeControllers: Map<string, AbortController>,
  isDisposed: () => boolean,
  args: PrivateBotTurn
): Promise<void> {
  const { peerEndpointId, bot, triggerMessageId, triggerBody, threadId, isOwnerRequest } = args
  const nowMs = deps.now ?? (() => Date.now())
  const stepThrottleMs = deps.stepThrottleMs ?? DEFAULT_STEP_THROTTLE_MS
  const localEndpointId = deps.service.getLocalEndpointId()
  const runId = randomUUID()
  const startedAt = nowMs()
  const avatar = buildBotAvatarDescriptor(bot)
  const controller = new AbortController()
  activeControllers.set(runId, controller)
  const stopAuthorizationCheck =
    args.reauthorize &&
    watchScopedRunAuthorization(args.reauthorize, controller, args.subscribeGrantChanges)

  const { emitStatus, pushStepLabel, markStepSent } = createPrivateBotStatusEmitter({
    service: deps.service,
    peerEndpointId,
    localEndpointId,
    bot,
    avatar,
    runId,
    startedAt,
    triggerMessageId,
    threadId,
    stepThrottleMs,
    nowMs,
    isDisposed: () => isDisposed()
  })

  try {
    await emitStatus('working', 'Reading conversation')
    markStepSent('Reading conversation')

    const peerDisplayName = deps.getPeerDisplayName?.(peerEndpointId) ?? null
    const peerAccountId = parseP2pEndpointId(peerEndpointId).entityId
    const localAccountId =
      deps.getLocalAccountId?.() ?? parseP2pEndpointId(localEndpointId).entityId
    const memoryScope = isOwnerRequest
      ? await resolveOwnerPrivateMemoryScope({
          localEndpointId,
          peerEndpointId,
          localAccountId,
          peerAccountId,
          peerDisplayName,
          resolveConversationScope: deps.resolveConversationScope
        })
      : null

    const turnCtx = preparePrivateBotTurnContext({
      localEndpointId,
      peerEndpointId,
      localAccountId,
      editsWithoutAsking: deps.editsWithoutAsking?.(bot) ?? false,
      runsCommandsWithoutAsking: deps.runsCommandsWithoutAsking?.(bot) ?? false,
      trustStore: args.reauthorize ? undefined : deps.trustStore,
      peerDisplayName,
      bot,
      triggerMessageId,
      triggerBody,
      isOwnerRequest,
      historyRows: args.reauthorize
        ? []
        : deps.service
            .listPrivateMessages(peerEndpointId, 40)
            .filter((row) => (row.threadId ?? null) === (threadId ?? null)),
      memoryScope
    })

    const { gate, itemUid } = await gatePrivateBotNonOwnerTurn({
      bot,
      peerEndpointId,
      peerDisplayName,
      runId,
      triggerBody,
      turnCtx,
      trustStore: args.reauthorize ? undefined : deps.trustStore,
      approvalRegistry: deps.approvalRegistry,
      botItems: deps.botItems,
      signal: controller.signal,
      now: deps.now,
      onStatus: (label) => emitStatus('working', label)
    })
    if (gate.outcome === 'aborted' || isDisposed() || controller.signal.aborted) {
      return
    }
    if (gate.outcome === 'declined') {
      await emitStatus('completed', null)
      return
    }
    if (args.reauthorize && !(await args.reauthorize())) {
      return
    }
    const ownerApproved = gate.outcome === 'approved'
    const ownerGuidance = gate.outcome === 'approved' ? (gate.guidance ?? null) : null
    if (ownerApproved) {
      await emitStatus('working', 'Working')
    }
    const effectivePrompt = ownerApproved
      ? turnCtx.buildPrompt({ ownerGuidance, ownerApproved: true })
      : turnCtx.prompt

    const callbacks: BotTurnCallbacks = {
      onStepEvent: (event) => pushStepLabel(sanitizeStepLabel(event)),
      onNeedsOwnerApproval: async () => pushStepLabel('Waiting for owner approval'),
      onWaiting: async () => pushStepLabel('Checking details'),
      onResumedWorking: async () => pushStepLabel('Working')
    }

    const { result } = await executeBotTurnWithFailover({
      bot,
      // The owner's local pick for this 1:1 chat, else the bot's own primary and fallbacks; a
      // turn whose tools are cut off only ever runs on an agent that can cut them off.
      plan: sharedTurnModelPlan(
        bot,
        turnCtx.policy,
        deps.resolveDirectConversationId?.(peerEndpointId) ?? undefined,
        deps.resolveModelPolicy
      ),
      signal: controller.signal,
      resolveFailoverProvider: deps.resolveFailoverProvider,
      turnPolicy: turnCtx.policy,
      // The peer sees only that the bot keeps working; which provider, and why, is the owner's.
      onSwitched: (info) => {
        pushStepLabel('Working')
        deps.onProviderSwitched?.({ ...info, botId: bot.id })
      },
      executeTurn: (effectiveBot) => {
        assertConfinedBotAgentSupported(effectiveBot.agent, turnCtx.policy)
        return deps.executeTurn({
          bot: effectiveBot,
          sessionId: turnCtx.sessionId,
          conversationId: turnCtx.conversationId,
          conversationKind: 'direct',
          conversationTitle: peerDisplayName ?? 'Direct message',
          runId,
          approvalConversationId: peerEndpointId,
          prompt: effectivePrompt,
          policy: turnCtx.policy,
          memoryScope,
          signal: controller.signal,
          callbacks
        })
      }
    })

    if (
      isDisposed() ||
      controller.signal.aborted ||
      (args.reauthorize && !(await args.reauthorize()))
    ) {
      return
    }

    const deliverableReply = resolveDeliverableBotReply(result.replyText)
    const cleanReply = deliverableReply
      ? !isOwnerRequest
        ? sanitizeExternalBotReply(deliverableReply, { ownerGuidance }) || null
        : deliverableReply
      : null
    if (!cleanReply) {
      await emitStatus('completed', null)
      return
    }
    await deliverPrivateBotReply({
      service: deps.service,
      peerEndpointId,
      localEndpointId,
      bot,
      avatar,
      runId,
      triggerMessageId,
      threadId,
      body: cleanReply,
      botItems: deps.botItems,
      itemUid,
      turnCtx
    })
    await emitStatus('completed', null)
  } catch (error) {
    if (!isDisposed() && !controller.signal.aborted) {
      const ownerNotified = isOwnerRequest
        ? false
        : (await deps.onTurnFailed?.({ botId: bot.id, error })) === true
      await deliverPrivateBotReply({
        service: deps.service,
        peerEndpointId,
        localEndpointId,
        bot,
        avatar,
        runId,
        triggerMessageId,
        threadId,
        body: formatSanitizedBotFailureReply(
          error,
          isOwnerRequest ? 'owner' : ownerNotified ? 'member' : 'member-owner-unaware'
        ),
        isError: true
      }).catch(() => {})
      await emitStatus('failed', null)
    }
    deps.onError?.(error)
  } finally {
    stopAuthorizationCheck?.()
    activeControllers.delete(runId)
  }
}
