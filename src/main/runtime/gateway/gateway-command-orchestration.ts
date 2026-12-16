import type { GatewayDecisionResolution } from '../../../shared/gateway/gateway-v1'
import { ORCHESTRATION_LEGACY_RUN_ID } from '../../../shared/orchestration/orchestration-rpc-contract'
import type { KnotportRuntimeService } from '../knotport-runtime'
import { deliverQuestionAnswer } from '../orchestration/mailbox/questions/question-answer-delivery'
import { OrchestrationError } from '../orchestration/orchestration-error'
import type { GatewayCommandEffect } from './gateway-command-authority'

type Reply = Awaited<ReturnType<GatewayCommandEffect>>
type Admission = Parameters<GatewayCommandEffect>[1]['admit']
type Host = Pick<
  KnotportRuntimeService,
  'getOrchestrationDb' | 'notifyMessageWaiters' | 'notifyMessageArrived'
>

function textResolution(text: string | null): GatewayDecisionResolution | undefined {
  return text === null ? undefined : { answer: { kind: 'text', text } }
}

export function answerGatewayOrchestration(
  runtime: Host,
  target: { kind: 'gate'; gateId: string } | { kind: 'mail'; messageId: string },
  text: string,
  attentionId: string,
  admit: Admission
): Reply {
  const db = runtime.getOrchestrationDb()
  const gate = target.kind === 'gate' ? db.getGate(target.gateId) : undefined
  const question = target.kind === 'mail' ? db.getQuestion(target.messageId) : undefined
  const runId = gate?.run_id ?? question?.run_id
  const run = runId ? db.getRun(runId) : undefined
  if (
    !run ||
    run.id === ORCHESTRATION_LEGACY_RUN_ID ||
    run.legacy ||
    run.home_database !== 'this_database'
  ) {
    return { status: 'refused' }
  }
  if (gate) {
    if (gate.status !== 'pending') {
      return gate.status === 'timeout'
        ? { status: 'expired' }
        : { status: 'conflict', resolution: textResolution(gate.resolution) }
    }
    const blocked = admit()
    if (blocked) {
      return { status: blocked }
    }
    try {
      const applied = db.resolveGate(gate.id, text, { requirePending: true })
      return applied ? { status: 'applied', resourceId: attentionId } : { status: 'conflict' }
    } catch (error) {
      if (error instanceof OrchestrationError && error.code === 'answer_conflict') {
        const current = db.getGate(gate.id)
        return current?.status === 'timeout'
          ? { status: 'expired' }
          : { status: 'conflict', resolution: textResolution(current?.resolution ?? null) }
      }
      throw error
    }
  }
  if (!question) {
    return { status: 'conflict' }
  }
  const message = db.getMessageById(question.message_id)
  if (
    message?.to_handle !== `run:${run.id}` ||
    message.delivery_contract !== 'current_delivery' ||
    db.getFederatedDispatch(question.dispatch_id)
  ) {
    return { status: 'refused' }
  }
  if (question.status !== 'pending') {
    return { status: 'conflict', resolution: textResolution(question.answer_body) }
  }
  const blocked = admit()
  if (blocked) {
    return { status: blocked }
  }
  try {
    const answered = db.answerQuestion({
      messageId: question.message_id,
      runId: run.id,
      consumerGeneration: run.consumer_generation,
      body: text
    })
    if (answered.duplicate) {
      return { status: 'conflict', resolution: textResolution(answered.question.answer_body) }
    }
    deliverQuestionAnswer(runtime, answered.question)
    return { status: 'applied', resourceId: attentionId }
  } catch (error) {
    if (
      error instanceof OrchestrationError &&
      ['answer_conflict', 'dispatch_inactive', 'consumer_fenced'].includes(error.code)
    ) {
      return {
        status: 'conflict',
        resolution: textResolution(db.getQuestion(question.message_id)?.answer_body ?? null)
      }
    }
    throw error
  }
}
