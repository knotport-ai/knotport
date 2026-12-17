// Who made an item event, as Activity names them: You, the owner or a teammate by name, Knotport, the bot,
// the maker, or another agent.
import type { Bot } from '../bot-types'
import type { BotItem, BotItemEvent } from './bot-items'

type Translate = (key: string, fallback: string, values?: Record<string, unknown>) => string

/** `viewer`: the bot as this computer has it; a teammate's copy says who is looking (`shareViewer`). */
export function botItemActorName(
  event: BotItemEvent,
  item: BotItem,
  t: Translate,
  viewer?: Pick<Bot, 'shareViewer'>,
  directory?: ReadonlyMap<string, Pick<Bot, 'name'>>
): string {
  const you = t('bots.items.activity.you', 'You')
  const other = () => t('bots.items.activity.anotherAgent', 'Another agent')
  if (event.kind === 'commented') {
    const sender = event.sender
    if (sender) {
      const name = directory?.get(sender.botId)?.name ?? (sender.name || other())
      return sender.fromWorker ? `${name} · ${t('bots.activity.worker', 'Worker')}` : name
    }
    if (isPeerComment(event)) {
      return other()
    }
  }
  switch (event.actor.kind) {
    case 'owner': {
      const { person } = event.actor
      const looking = viewer?.shareViewer
      if (person) {
        return person.accountId === looking?.accountId ? you : person.name
      }
      return looking ? (looking.ownerName ?? t('bots.items.filter.owner', 'Owner')) : you
    }
    case 'knotport':
      return 'Knotport'
    case 'bot':
      const visible = directory?.get(event.actor.botId)
      if (visible) {
        return visible.name
      }
      if (event.actor.botId === item.owner.botId) {
        return item.owner.name ?? ''
      }
      return event.actor.botId === item.madeBy?.botId ? (item.madeBy.name ?? '') : other()
  }
}

/** Never attribute an older peer question to the recipient or infer a sender from prose. */
export function isPeerComment(event: BotItemEvent): boolean {
  return (
    event.kind === 'commented' &&
    (typeof event.data.botMailId === 'string' ||
      (event.actor.kind === 'knotport' && event.actor.why === 'bot-status'))
  )
}

export function botItemCommentActor(event: BotItemEvent) {
  return event.sender || isPeerComment(event)
    ? { kind: 'bot' as const, botId: event.sender?.botId }
    : event.actor
}
