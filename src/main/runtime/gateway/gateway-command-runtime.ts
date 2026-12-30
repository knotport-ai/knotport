import { AGENT_SESSION_ATTACHMENTS_DIR_NAME } from '../../../shared/agent-session/agent-session-attachments'
import { agentSessionSendBodyFingerprint } from '../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { OWNER_ACTS_FOR } from '../../../shared/bots/bot-acts-for'
import { botOnSetup } from '../../../shared/bots/bot-agent-setup'
import { runtimeBotChats, startBotSession } from '../../bots/bot-chat-session'
import { chatThatTookIt } from '../../bots/bot-automation-sessions'
import { botMessageBody } from '../../bots/bot-run-message-body'
import type { KnotportRuntimeService } from '../knotport-runtime'
import { RpcDispatcher } from '../rpc/dispatcher'
import {
  DEFAULT_LAZY_RPC_METHOD_GROUPS,
  EAGER_RPC_METHODS
} from '../rpc/methods/eager-rpc-method-registry'
import { GatewayCommandReceiptSchema } from '../../../shared/gateway/gateway-v1'
import { answerGatewayOrchestration } from './gateway-command-orchestration'
import type { GatewayCommandEffect } from './gateway-command-authority'
import {
  dispatchGatewayAction,
  effectFree,
  GatewayAdmissionError,
  isBotFailure,
  isConflict,
  requireCurrentAdmission,
  type EffectContext
} from './gateway-command-dispatch'
import { dismissGatewayDecision } from './gateway-command-dismiss'
import { answerGatewayStructuredPrompt } from './gateway-command-structured'
import { answerGatewaySharedBotApproval } from './gateway-shared-bot-approvals'
import { compactGatewayText } from './gateway-compact-text'
import { formatPlainTextPreview } from '../../../shared/text/markdown-preview'
import { gatewayChatMessageId } from './gateway-operation-id'
import { gatewayMayMessageBotChat } from './gateway-bot-chat-access'
import { readAgentSessionRecordStore } from '../orchestration/addressing/session-lineage/structured-session-lineage'

type DecisionCommand = Extract<Parameters<GatewayCommandEffect>[0], { type: 'answerDecision' }>

async function answerDecision(
  runtime: KnotportRuntimeService,
  dispatcher: RpcDispatcher,
  command: DecisionCommand,
  context: EffectContext
): ReturnType<GatewayCommandEffect> {
  const { answer, attentionId } = command
  const target = context.decision?.target
  if (target?.kind === 'sharedBotApproval') {
    return answerGatewaySharedBotApproval(target, command, context)
  }
  if (target?.kind === 'structured') {
    return answerGatewayStructuredPrompt(runtime, dispatcher, target, command, context)
  }
  if (target?.kind === 'worker') {
    if (answer.kind !== 'choice' || (answer.choiceId !== 'allow' && answer.choiceId !== 'deny')) {
      return { status: 'refused' }
    }
    const result = await dispatchGatewayAction(
      dispatcher,
      context,
      'orchestration.approvalAnswer',
      {
        dispatch: target.dispatchId,
        prompt: target.promptId,
        decision: answer.choiceId,
        reason: answer.reason
      }
    )
    if (result.ok) {
      const workerApproval = GatewayCommandReceiptSchema.shape.workerApproval.parse(result.result)
      return { status: 'applied', resourceId: attentionId, workerApproval }
    }
    if (isConflict(result.error.code)) {
      return { status: 'conflict' }
    }
    const blocked = result.admissionFailure
    if (blocked || effectFree(result.error.data) || result.error.code === 'invalid_argument') {
      return { status: blocked ?? 'refused' }
    }
    throw new Error('Worker approval outcome is unknown')
  }
  if (answer.kind !== 'text' || !answer.text.trim()) {
    return { status: 'refused' }
  }
  if (target?.kind === 'chat') {
    // The answer is the owner's next message in that chat, so the desktop shows it like any other.
    const bot = runtime.bots.enabled() && runtime.bots.list().find(({ id }) => id === target.botId)
    if (!bot || bot.paused || answer.text.includes(AGENT_SESSION_ATTACHMENTS_DIR_NAME)) {
      return { status: 'refused' }
    }
    const turn = readAgentSessionRecordStore()?.getRecord(target.sessionId)?.lastTurn
    // Someone already carried the chat on, here or on the desktop: this question is not the open one.
    if (turn?.state !== 'settled' || String(turn.at) !== context.decision?.sourceRevision) {
      return { status: 'conflict' }
    }
    try {
      requireCurrentAdmission(context)
      if (!gatewayMayMessageBotChat(runtime, bot, target.sessionId)) {
        return { status: 'refused' }
      }
      const { outcome } = await runtimeBotChats(runtime).sendToSession(
        bot.id,
        target.sessionId,
        answer.text,
        {
          messageId: gatewayChatMessageId(context.operationId, context.admittedAt),
          beforeDelivery: () => context.admit() === undefined
        }
      )
      // The chat did not take the message, so the question is still open and nothing is recorded.
      const declined =
        outcome.kind === 'refused'
          ? `${outcome.refusal.code}: ${outcome.refusal.message}`
          : outcome.kind === 'sent' && outcome.submission?.dispatchState === 'rejected'
            ? (outcome.submission.reason ?? 'rejected')
            : undefined
      if (declined !== undefined) {
        console.warn(`[gateway] A bot chat did not take a phone answer (${declined})`)
        return { status: 'refused' }
      }
      return { status: 'applied', resourceId: attentionId }
    } catch (error) {
      if (error instanceof GatewayAdmissionError) {
        return { status: error.status }
      }
      const blocked = context.admit()
      if (blocked && error instanceof Error && error.name === 'AbortError') {
        return { status: blocked }
      }
      throw error
    }
  }
  if (target?.kind === 'mail' || target?.kind === 'gate') {
    return answerGatewayOrchestration(runtime, target, answer.text, attentionId, context.admit)
  }
  if (target?.kind !== 'botItem' || answer.text.includes(AGENT_SESSION_ATTACHMENTS_DIR_NAME)) {
    return { status: 'refused' }
  }
  const item = await runtime.botItems.store().get(target.itemUid)
  if (
    !item ||
    item.actsForAccounts !== null ||
    item.ownerBotId !== target.botId ||
    (target.questionLine === undefined && String(item.version) !== context.decision?.sourceRevision)
  ) {
    return { status: 'conflict' }
  }
  const result = await dispatchGatewayAction(dispatcher, context, 'bots.items.owner.comment', {
    botId: target.botId,
    item: target.itemUid,
    questionId: target.questionId,
    questionLine: target.questionLine,
    requestId: context.operationId,
    text: answer.text
  })
  if (result.ok) {
    return { status: 'applied', resourceId: attentionId }
  }
  if (isConflict(result.error.code)) {
    return { status: 'conflict' }
  }
  const blocked = result.admissionFailure
  if (
    blocked ||
    result.error.code === 'invalid_argument' ||
    result.error.code === 'not_found' ||
    isBotFailure(result.error.data)
  ) {
    return { status: blocked ?? 'refused' }
  }
  throw new Error('Bot item answer outcome is unknown')
}

export function createGatewayCommandEffect(
  runtime: KnotportRuntimeService,
  onLaunch: (id: string, launching: boolean) => void
): GatewayCommandEffect {
  const dispatcher = new RpcDispatcher({
    runtime,
    methods: EAGER_RPC_METHODS,
    lazyGroups: DEFAULT_LAZY_RPC_METHOD_GROUPS
  })
  return async (command, context) => {
    if (command.type === 'answerDecision') {
      return answerDecision(runtime, dispatcher, command, context)
    }
    if (command.type === 'dismissDecision') {
      return dismissGatewayDecision(runtime, dispatcher, command, context)
    }
    const bot = runtime.bots.enabled() && runtime.bots.list().find(({ id }) => id === command.botId)
    const text = command.type === 'startTask' ? command.instruction : command.text
    if (!bot || bot.paused || !text.trim() || text.includes(AGENT_SESSION_ATTACHMENTS_DIR_NAME)) {
      return { status: 'refused' }
    }
    const beforeDelivery = () => context.admit() === undefined
    if (command.type === 'startTask') {
      const sessionId = context.operationId
      const createdAt = Date.now()
      const targetBot = command.launch
        ? botOnSetup(bot, { agent: bot.agent, launch: command.launch })
        : bot
      onLaunch(sessionId, true)
      try {
        await startBotSession(runtime, targetBot, {
          sessionId,
          background: true,
          actsFor: { actsFor: [...OWNER_ACTS_FOR] },
          refuseDuringShutdown: true,
          message: {
            text,
            clientMessageId: context.operationId,
            run: { beforeDelivery }
          },
          beforeFirstMessage: () => requireCurrentAdmission(context),
          beforeDelivery
        })
        return {
          status: 'applied',
          resourceId: `gateway-task:${sessionId}`,
          startedTask: {
            sessionId,
            clientMessageId: context.operationId,
            fingerprint: agentSessionSendBodyFingerprint(sessionId, botMessageBody(text)),
            task: {
              id: `gateway-task:${sessionId}`,
              // What was asked, like any other chat's title; the bot is named by `botId`.
              title:
                compactGatewayText(formatPlainTextPreview(text), 160) ||
                compactGatewayText(bot.name, 160),
              conversationId: sessionId,
              status: 'running',
              botId: bot.id,
              createdAt
            }
          }
        }
      } catch (error) {
        onLaunch(sessionId, false)
        if (error instanceof GatewayAdmissionError) {
          return { status: error.status }
        }
        throw error
      }
    }
    const chats = runtimeBotChats(runtime)
    const sessionId = command.conversationId
    const run = {
      messageId: gatewayChatMessageId(context.operationId, context.admittedAt),
      beforeDelivery,
      ownerChat: {
        verify: (id: string) =>
          (!sessionId || sessionId === id) && gatewayMayMessageBotChat(runtime, bot, id),
        ...(sessionId && command.botTurnEpoch && command.steerIntoTurnItemId
          ? { botTurnEpoch: command.botTurnEpoch, steerIntoTurnItemId: command.steerIntoTurnItemId }
          : {})
      }
    }
    const checkChat = (id: string | undefined) => {
      requireCurrentAdmission(context)
      if (id && !gatewayMayMessageBotChat(runtime, bot, id)) {
        throw new GatewayAdmissionError('refused')
      }
    }
    try {
      if (sessionId) {
        checkChat(sessionId)
      }
      const delivery = sessionId
        ? await chats.sendToSession(bot.id, sessionId, command.text, run)
        : await chats.sendToChat(bot.id, 'owner', command.text, undefined, run, checkChat)
      return { status: 'applied', resourceId: chatThatTookIt(delivery).sessionId }
    } catch (error) {
      if (error instanceof GatewayAdmissionError) {
        return { status: error.status }
      }
      const blocked = context.admit()
      if (blocked && error instanceof Error && error.name === 'AbortError') {
        return { status: blocked }
      }
      throw error
    }
  }
}
