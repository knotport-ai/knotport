// The phone's Dismiss: ends what a bot item asks through the panel's own dismissal, which notifies nobody.
import type { GatewayCommand } from '../../../shared/gateway/gateway-v1'
import { botItemEventId } from '../../../shared/bots/bot-items'
import type { KnotportRuntimeService } from '../knotport-runtime'
import type { RpcDispatcher } from '../rpc/dispatcher'
import type { GatewayCommandEffect } from './gateway-command-authority'
import { dispatchGatewayAction, isConflict, type EffectContext } from './gateway-command-dispatch'

type DismissCommand = Extract<GatewayCommand, { type: 'dismissDecision' }>

export async function dismissGatewayDecision(
  runtime: KnotportRuntimeService,
  dispatcher: RpcDispatcher,
  command: DismissCommand,
  context: EffectContext
): ReturnType<GatewayCommandEffect> {
  const target = context.decision?.target
  // Every other kind has something waiting on its answer, so it takes one or none.
  if (target?.kind !== 'botItem') {
    return { status: 'refused' }
  }
  const item = await runtime.botItems.store().get(target.itemUid)
  if (!item || item.actsForAccounts !== null || item.ownerBotId !== target.botId) {
    return { status: 'conflict' }
  }
  const result = await dispatchGatewayAction(dispatcher, context, 'bots.items.owner.dismiss', {
    botId: target.botId,
    items: [target.itemUid],
    questionIds: { [target.itemUid]: target.questionId }
  })
  if (result.ok) {
    return { status: 'applied', resourceId: command.attentionId }
  }
  if (isConflict(result.error.code)) {
    return { status: 'conflict' }
  }
  const blocked = result.admissionFailure
  if (blocked || result.error.code === 'invalid_argument' || result.error.code === 'not_found') {
    return { status: blocked ?? 'refused' }
  }
  throw new Error('Bot item dismissal outcome is unknown')
}

/** Whether the owner's dismissal of that attention's question landed, for a command cut off before it
 *  recorded its result. */
export async function gatewayDismissalLanded(
  runtime: KnotportRuntimeService,
  attentionId: string
): Promise<boolean> {
  const [, uid, ask] = /^bot-item-attention:(.+?):(\d+)(?::line:\d+)?$/.exec(attentionId) ?? []
  if (!uid || !ask) {
    return false
  }
  const questionId = botItemEventId(Number(ask))
  const events = await runtime.botItems.store().events(uid, Number(ask), 200)
  return events.some(
    ({ data }) =>
      data.cause === 'dismissed' && (data.question === questionId || data.delivery === questionId)
  )
}
