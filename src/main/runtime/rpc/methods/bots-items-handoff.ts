import type { BotItemsAddParams } from '../../../../shared/rpc-contract/bots-items-params'
import { actsForOwner, OWNER_ACTS_FOR } from '../../../../shared/bots/bot-acts-for'
import { BotItemError } from '../../../bots/bot-item-error'
import { readBotConversationActsFor } from '../../../bots/bot-conversation-acts-for'
import type { RpcContext } from '../core'
import { writeResult, type BotItemWriteResult } from './bots-items-write-support'
import type { BotItemWriter } from './bots-items-caller'

// A desktop handoff attaches to the verified destination itself. It never delegates, uses the
// previous turn's origin or grants access to a shared audience.
export async function addHandoffItem(
  handoff: NonNullable<BotItemsAddParams['handoff']>,
  params: BotItemsAddParams,
  context: RpcContext,
  writer: BotItemWriter
): Promise<BotItemWriteResult> {
  const { bot, sessionId, actor } = writer
  const origin = readBotConversationActsFor(context.runtime, actor.chatId)
  if (
    context.caller?.kind !== 'desktop' ||
    (context.callerScope && context.callerScope.kind !== 'owner') ||
    context.pairedDeviceId !== undefined ||
    handoff.botId !== bot.id ||
    handoff.sessionId !== sessionId ||
    bot.hostId !== 'local' ||
    bot.paused ||
    bot.remoteBot ||
    bot.shareViewer ||
    writer.peopleOrigin ||
    writer.actsForAccounts ||
    !origin ||
    !actsForOwner(origin.actsFor) ||
    !['home', 'chat'].includes(writer.source.kind) ||
    params.callerSessionId ||
    params.chat ||
    params.forBot ||
    params.links ||
    params.listeningReview ||
    params.listeningModel !== undefined
  ) {
    throw new BotItemError('invalid_argument', 'Choose an available chat owned by this desktop.')
  }
  const store = context.runtime.botItems.store()
  const previous = await store.get(handoff.requestId)
  if (previous) {
    if (
      previous.chatId !== actor.chatId ||
      previous.ownerBotId !== bot.id ||
      previous.actsForAccounts ||
      previous.title !== params.title ||
      previous.description !== params.description
    ) {
      throw new BotItemError('invalid_argument', 'This handoff has already been tracked.')
    }
    const [item] = await context.runtime.botItems.views([previous])
    return { item: item!, eventId: null, unchanged: true }
  }
  const outcome = await store.add(
    {
      uid: handoff.requestId,
      ownerBotId: bot.id,
      chatId: actor.chatId,
      source: writer.source,
      title: params.title,
      description: params.description,
      status: 'working',
      links: [],
      actsFor: [...OWNER_ACTS_FOR]
    },
    actor
  )
  return writeResult(context, outcome, writer)
}
