import {
  GatewayCommandReceiptSchema,
  type GatewayCommand,
  type GatewayCommandReceipt
} from '../../../shared/gateway/gateway-v1'
import { agentSessionSendBodyFingerprint } from '../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { createStructuredAgentSessionOperationId } from '../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { botOfHomeWorkspace } from '../../../shared/bots/bot-homes'
import { botMessageBody } from '../../bots/bot-run-message-body'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { KnotportRuntimeService } from '../knotport-runtime'
import type { GatewayStartedTask } from './gateway-command-ledger'
import { compactGatewayText } from './gateway-compact-text'
import { formatPlainTextPreview } from '../../../shared/text/markdown-preview'
import { gatewayDismissalLanded } from './gateway-command-dismiss'
import { gatewayChatMessageId } from './gateway-operation-id'
import { commandReceiptScope } from '../../native-chat/agent-session-journal/writing/command-receipt-schema'

type Recovered = { receipt: GatewayCommandReceipt; startedTask?: GatewayStartedTask }

export async function recoverGatewayCommand(
  runtime: KnotportRuntimeService,
  command: GatewayCommand,
  receipt: GatewayCommandReceipt,
  operationId: string
): Promise<Recovered | undefined> {
  if (command.type === 'answerDecision') {
    const answer = { actor: receipt.actor, answer: command.answer }
    const settled = {
      ...receipt,
      status: 'applied' as const,
      resourceId: command.attentionId,
      resolution: answer
    }
    if (command.attentionId.startsWith('worker-approval:') && command.answer.kind === 'choice') {
      const canonical = runtime
        .getOrchestrationDb()
        .getMutationReceipt(receipt.actor.deviceId, operationId)
      if (
        canonical?.state !== 'completed' ||
        canonical.method !== 'orchestration.approvalAnswer' ||
        !canonical.receipt
      ) {
        return undefined
      }
      const parsed = GatewayCommandReceiptSchema.shape.workerApproval.safeParse(
        JSON.parse(canonical.receipt)
      )
      const approval = parsed.data
      if (
        approval &&
        approval.decision === command.answer.choiceId &&
        `worker-approval:${approval.dispatchId}:${approval.approvalId}` === command.attentionId
      ) {
        return { receipt: { ...settled, workerApproval: approval } }
      }
    }
    const needsYou = /^bot-item-attention:(.+?):\d+(?::line:\d+)?$/.exec(command.attentionId)
    if (
      needsYou &&
      (await runtime.botItems.store().ownerCommentByRequest(needsYou[1], operationId)) !== null
    ) {
      return { receipt: settled }
    }
    const structured = /^structured-prompt:([^:]+):(.+)$/.exec(command.attentionId)
    if (structured && receipt.admittedAt !== undefined) {
      const [, sessionId, itemId] = structured
      const host = getStructuredAgentSessionHost()
      const callerKey = receipt.actor.deviceId.startsWith('desktop:')
        ? 'trusted-local:runtime'
        : receipt.actor.deviceId
      const nativeId = createStructuredAgentSessionOperationId(
        () => operationId,
        receipt.admittedAt
      )
      const canonical = await host?.deps.store.readCommandReceipt(
        commandReceiptScope(callerKey),
        nativeId
      )
      if (
        canonical?.verdict === 'readable' &&
        canonical.receipt.status === 'accepted' &&
        canonical.receipt.sessionId === sessionId &&
        canonical.receipt.method.startsWith('agentSession.respondTo:') &&
        canonical.receipt.result.kind === 'prompt-answer' &&
        canonical.receipt.result.itemId === itemId
      ) {
        return { receipt: settled }
      }
    }
    const chat = /^bot-chat-question:(.+):\d+$/.exec(command.attentionId)
    if (chat && command.answer.kind === 'text' && receipt.admittedAt !== undefined) {
      const reads = await getStructuredAgentSessionHost()
        ?.journalReads(receipt.deliverySessionId ?? chat[1])
        .catch(() => undefined)
      const sent = await reads?.submission(gatewayChatMessageId(operationId, receipt.admittedAt))
      if (sent?.dispatchState === 'accepted') {
        return { receipt: settled }
      }
    }
    return undefined
  }

  if (command.type === 'dismissDecision') {
    return (await gatewayDismissalLanded(runtime, command.attentionId))
      ? { receipt: { ...receipt, status: 'applied', resourceId: command.attentionId } }
      : undefined
  }
  if (command.type !== 'startTask' && command.type !== 'messageBot') {
    return undefined
  }
  const host = getStructuredAgentSessionHost()
  const bot = runtime.bots.list().find(({ id }) => id === command.botId)
  const sessionId =
    command.type === 'startTask' ? operationId : (command.conversationId ?? bot?.chatSessionId)
  if (!host || !sessionId || !bot) {
    return undefined
  }
  const record = host.deps.store.getRecord(sessionId)
  if (
    record?.location.executionHostId !== LOCAL_EXECUTION_HOST_ID ||
    !botOfHomeWorkspace([bot], record.location.workspaceId)
  ) {
    return undefined
  }
  const reads = await host.journalReads(sessionId)
  // A message into an existing chat went under the chat's own id shape; a new task's first message
  // went under the operation id, which is also its session.
  const messageId =
    command.type === 'messageBot' && receipt.admittedAt !== undefined
      ? gatewayChatMessageId(operationId, receipt.admittedAt)
      : operationId
  const fingerprint = agentSessionSendBodyFingerprint(
    sessionId,
    botMessageBody(command.type === 'startTask' ? command.instruction : command.text)
  )
  let submission = await reads.submission(messageId)
  if (!submission && command.type === 'messageBot' && reads.queue) {
    const queued = await reads.queue({ kind: 'get', messageId, facts: { reopenFloor: null } })
    const card = queued.kind === 'get' ? queued.card : null
    if (
      card?.ownerBotId === bot.id &&
      card.state === 'waiting' &&
      card.fingerprint === fingerprint
    ) {
      return { receipt: { ...receipt, status: 'applied', resourceId: sessionId } }
    }
  }
  if (!submission && command.type === 'messageBot' && reads.operationWindow) {
    const { snapshot } = await reads.operationWindow({
      operationIds: [messageId],
      withoutToolOutput: true
    })
    submission = snapshot.submissions.findLast(
      (send) =>
        send.queuedMessageId === messageId &&
        send.ownerBotId === bot.id &&
        send.dispatchState === 'accepted'
    )
  }
  if (submission?.dispatchState !== 'accepted' || fingerprint !== submission.payloadFingerprint) {
    return undefined
  }
  if (command.type === 'messageBot') {
    return { receipt: { ...receipt, status: 'applied', resourceId: sessionId } }
  }
  const taskId = `gateway-task:${operationId}`
  return {
    receipt: { ...receipt, status: 'applied', resourceId: taskId },
    startedTask: {
      sessionId: operationId,
      clientMessageId: operationId,
      fingerprint,
      task: {
        id: taskId,
        // What was asked, like any other chat's title; the bot is named by `botId`.
        title:
          compactGatewayText(formatPlainTextPreview(command.instruction), 160) ||
          compactGatewayText(bot.name, 160),
        conversationId: operationId,
        status: 'running',
        botId: bot.id,
        createdAt: submission.submittedAt
      }
    }
  }
}
