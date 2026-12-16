import { computeAgentSessionPayloadFingerprint } from '../../../shared/agent-session/lifecycle/operations/agent-session-mutation-envelope'
import { createStructuredAgentSessionOperationId } from '../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { agentSessionPromptQuestions } from '../../../shared/agent-session/requests/prompts/agent-session-question-answer'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { RpcDispatcher } from '../rpc/dispatcher'
import { gatewayOwnerSession, type GatewaySessionAudience } from './gateway-bot-chat-access'
import type { GatewayCommandEffect } from './gateway-command-authority'
import {
  dispatchGatewayAction,
  effectFree,
  isConflict,
  type EffectContext
} from './gateway-command-dispatch'

type DecisionCommand = Extract<Parameters<GatewayCommandEffect>[0], { type: 'answerDecision' }>

export async function answerGatewayStructuredPrompt(
  runtime: GatewaySessionAudience,
  dispatcher: RpcDispatcher,
  target: { sessionId: string; itemId: string },
  command: DecisionCommand,
  context: EffectContext
): ReturnType<GatewayCommandEffect> {
  const host = getStructuredAgentSessionHost()
  if (
    host?.deps.store.getRecord(target.sessionId)?.location.executionHostId !==
    LOCAL_EXECUTION_HOST_ID
  ) {
    return { status: 'conflict' }
  }
  const work = await host.currentWork(target.sessionId)
  const item = work?.actionablePrompts().find(({ itemId }) => itemId === target.itemId)
  const conversation = host.deps.store.getConversation(target.sessionId)
  if (context.channel === 'pairedDevice' && !gatewayOwnerSession(runtime, target.sessionId)) {
    return { status: 'refused' }
  }
  if (!item || !conversation || String(item.revision) !== context.decision?.sourceRevision) {
    return { status: 'conflict' }
  }
  const { body } = item
  const kind = body.kind
  if (kind !== 'approval' && kind !== 'question') {
    return { status: 'refused' }
  }
  const { answer } = command
  const fields = { itemId: item.itemId, expectedRevision: item.revision }
  let response:
    | { optionId: string; feedback?: string }
    | {
        answers: { questionId: string; optionIds: string[]; other?: string }[]
      }
  if (answer.kind === 'choice' && body.kind === 'approval') {
    response = {
      optionId: answer.choiceId,
      ...(answer.reason ? { feedback: answer.reason } : {})
    }
  } else if (body.kind === 'question' && (answer.kind === 'text' || answer.kind === 'choice')) {
    const questions = agentSessionPromptQuestions(body)
    if (questions.length !== 1) {
      return { status: 'refused' }
    }
    response = {
      answers: [
        {
          questionId: questions[0].id,
          optionIds: answer.kind === 'choice' ? [answer.choiceId] : [],
          ...(answer.kind === 'text' ? { other: answer.text } : {})
        }
      ]
    }
  } else if (body.kind === 'question' && answer.kind === 'questions') {
    response = {
      answers: answer.answers.map(({ questionId, values, other }) => ({
        questionId,
        optionIds: values,
        ...(other === undefined ? {} : { other })
      }))
    }
  } else {
    return { status: 'refused' }
  }
  const result = await dispatchGatewayAction(
    dispatcher,
    context,
    kind === 'approval' ? 'agentSession.respondToApproval' : 'agentSession.respondToQuestion',
    {
      ...fields,
      ...response,
      envelope: {
        sessionId: target.sessionId,
        clientOperationId: createStructuredAgentSessionOperationId(
          () => context.operationId,
          context.admittedAt
        ),
        expectedRuntimeFence: conversation.currentFence,
        payloadFingerprint: computeAgentSessionPayloadFingerprint({
          method: `agentSession.respondTo:${kind}`,
          sessionId: target.sessionId,
          fields: { ...fields, ...response }
        })
      }
    }
  )
  if (!result.ok) {
    const blocked = result.admissionFailure
    if (blocked || result.error.code === 'invalid_argument' || effectFree(result.error.data)) {
      return { status: blocked ?? 'refused' }
    }
    throw new Error('Structured decision outcome is unknown')
  }
  const reply = result.result
  if (reply && typeof reply === 'object' && 'ok' in reply && reply.ok === true) {
    return { status: 'applied', resourceId: command.attentionId }
  }
  const refusal =
    reply && typeof reply === 'object' && 'refusal' in reply ? reply.refusal : undefined
  if (
    refusal &&
    typeof refusal === 'object' &&
    'code' in refusal &&
    typeof refusal.code === 'string'
  ) {
    if (result.admissionFailure) {
      return { status: result.admissionFailure }
    }
    if (refusal.code === 'agent_session_operation_unknown') {
      throw new Error('Structured decision outcome is unknown')
    }
    return { status: isConflict(refusal.code) ? 'conflict' : 'refused' }
  }
  throw new Error('Unrecognized structured decision receipt')
}
