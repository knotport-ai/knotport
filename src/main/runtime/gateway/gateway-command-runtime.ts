import { AGENT_SESSION_ATTACHMENTS_DIR_NAME } from '../../../shared/agent-session/agent-session-attachments'
import { agentSessionSendBodyFingerprint } from '../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { actsForOwner, OWNER_ACTS_FOR } from '../../../shared/bots/bot-acts-for'
import { botOfHomeWorkspace } from '../../../shared/bots/bot-homes'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { runtimeBotChats, startBotSession } from '../../bots/bot-chat-session'
import { chatThatTookIt } from '../../bots/bot-automation-sessions'
import { botMessageBody } from '../../bots/bot-run-message-body'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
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
  isConflict,
  requireCurrentAdmission,
  type EffectContext
} from './gateway-command-dispatch'
import { answerGatewayStructuredPrompt } from './gateway-command-structured'
import { compactGatewayText } from './gateway-compact-text'

type DecisionCommand = Extract<Parameters<GatewayCommandEffect>[0], { type: 'answerDecision' }>

async function answerDecision(
  runtime: KnotportRuntimeService,
  dispatcher: RpcDispatcher,
  command: DecisionCommand,
  context: EffectContext
): ReturnType<GatewayCommandEffect> {
  const { answer, attentionId } = command
  const target = context.decision?.target
  if (target?.kind === 'structured') {
    return answerGatewayStructuredPrompt(dispatcher, target, command, context)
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
    String(item.version) !== context.decision?.sourceRevision
  ) {
    return { status: 'conflict' }
  }
  const result = await dispatchGatewayAction(dispatcher, context, 'bots.items.owner.comment', {
    botId: target.botId,
    item: target.itemUid,
    questionId: target.questionId,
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
  if (blocked || result.error.code === 'invalid_argument' || result.error.code === 'not_found') {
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
    const bot = runtime.bots.enabled() && runtime.bots.list().find(({ id }) => id === command.botId)
    const text = command.type === 'startTask' ? command.instruction : command.text
    if (!bot || bot.paused || !text.trim() || text.includes(AGENT_SESSION_ATTACHMENTS_DIR_NAME)) {
      return { status: 'refused' }
    }
    const beforeDelivery = () => context.admit() === undefined
    if (command.type === 'startTask') {
      const sessionId = context.operationId
      const createdAt = Date.now()
      onLaunch(sessionId, true)
      try {
        await startBotSession(runtime, bot, {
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
              title: compactGatewayText(bot.name, 160),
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
    const run = { messageId: context.operationId, beforeDelivery }
    if (sessionId) {
      const host = getStructuredAgentSessionHost()
      const record = host?.deps.store.getRecord(sessionId)
      const audience = runtime.getOrchestrationDb().getBotConversationActsFor(sessionId)
      if (
        record?.location.executionHostId !== LOCAL_EXECUTION_HOST_ID ||
        !botOfHomeWorkspace([bot], record.location.workspaceId) ||
        !audience ||
        audience.listHolder ||
        !actsForOwner(audience.actsFor)
      ) {
        return { status: 'refused' }
      }
    }
    try {
      const delivery = sessionId
        ? await chats.sendToSession(bot.id, sessionId, command.text, run)
        : await chats.sendToChat(bot.id, 'owner', command.text, undefined, run)
      return { status: 'applied', resourceId: chatThatTookIt(delivery).sessionId }
    } catch (error) {
      const blocked = context.admit()
      if (blocked && error instanceof Error && error.name === 'AbortError') {
        return { status: blocked }
      }
      throw error
    }
  }
}
