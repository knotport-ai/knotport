// One event in an item's Activity as a lightweight card-less row on the vertical timeline rail:
// avatar or event glyph in the 20 px rail column, muted 12 px sentence, optional note,
// and timestamp. Keeps routine system events quiet so substantive comment/worker cards stand out; a
// text edit is a card of its own (BotItemEditCard).
import { useContext } from 'react'
import { AlarmClockOff, Link, Pencil, Plus, UserRoundPen } from 'lucide-react'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import {
  botItemEventAssignee,
  isSameBotItemActorAssignee
} from '../../../../../shared/bots/bot-item-schema'
import {
  BOT_ITEM_STATUSES,
  type BotItem,
  type BotItemEvent
} from '../../../../../shared/bots/bot-items'
import { botItemActorName } from '../../../../../shared/bots/bot-item-actor-name'
import { botItemDeliveryDecisionWords } from '../../../../../shared/bots/bot-item-delivery-words'
import { itemWaitEnded, linkedWaitsOnly } from '../../../../../shared/automations/item-wait-events'
import { botItemOwnerAssigneeLabel } from './BotItemAssigneeMenu'
import { botItemStatusName } from './bot-item-status-name'
import { BotItemDirectory, BotItemActorAvatar } from './BotItemActivityCard'
import { BotItemMarkdown } from './BotItemMarkdown'
import { BotItemStatusGlyph } from './BotItemStatusGlyph'
import { BotItemReplacesNote } from './BotItemReplacesNote'
import { BotItemLinkedRefs } from './BotItemLinkedRefs'
import { ItemWaitEndedLine, ItemWaitSetLine } from './ItemWaitLines'
import { formatBotItemSnoozeTime } from './bot-item-snooze-time'
import { flagChange, flagWords } from './bot-item-event-flags'
import { BotItemEditCard, isBotItemTextEdit } from './BotItemEditCard'
import { NativeChatMessageTimestamp } from '../../native-chat/messages/rows/NativeChatMessageTimestamp'

export const BOT_ITEM_ACTOR = 'font-medium text-foreground/80'
// Where a linked event's refs go in its translated sentence.
const LINKS_SLOT = '\u0000'

function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function statusWord(value: unknown, t: Translate): string {
  const status = BOT_ITEM_STATUSES.find((entry) => entry === value)
  return status ? botItemStatusName(status, t) : str(value)
}

function editedFields(data: BotItemEvent['data']): [string, unknown][] {
  return Object.entries(typeof data.fields === 'object' && data.fields !== null ? data.fields : {})
}

function assigneeLabel(
  v: unknown,
  names: ReadonlyMap<string, Bot>,
  t: Translate,
  bot: Bot
): string {
  const a = botItemEventAssignee(v)
  return !a
    ? ''
    : a.kind === 'owner'
      ? botItemOwnerAssigneeLabel(bot, t)
      : (a.botId && names.get(a.botId)?.name) ||
        a.name ||
        t('bots.items.activity.anotherAgent', 'Another agent')
}

function eventActorName(
  e: BotItemEvent,
  item: BotItem,
  names: ReadonlyMap<string, Bot>,
  t: Translate,
  bot: Bot
) {
  if (e.actor.kind === 'bot' && e.actor.botId !== item.owner.botId) {
    const from = e.kind === 'reassigned' ? botItemEventAssignee(e.data.from) : null
    const id = e.actor.botId
    const name =
      names.get(id)?.name ?? (from?.kind === 'bot' && from.botId === id ? from.name : null)
    if (name) {
      return name
    }
  }
  return botItemActorName(e, item, t, bot, names)
}

/** An event's sentence, its actor first; a status note and an edit's before and after go in the body. */
function EventBody({
  bot,
  actorName,
  event,
  statusGlyph = true
}: {
  bot: Bot
  actorName: string
  event: BotItemEvent
  /** Off where the row's own icon already shows the destination. */
  statusGlyph?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const botNames = useContext(BotItemDirectory)
  const by = <b className={BOT_ITEM_ACTOR}>{actorName}</b>
  const { data } = event
  switch (event.kind) {
    case 'commented':
      return <>{str(data.text)}</>
    case 'edited':
      // Only yes-or-no changes reach here, as sentences: a text edit has its own card.
      return (
        <>
          {editedFields(data).map(([field, change]) => {
            const flag = flagChange(field, change)
            return flag ? (
              <span key={field}>
                {by} {flagWords(flag, t)}
              </span>
            ) : null
          })}
        </>
      )
    case 'status': {
      const closed = (value: unknown) => value === 'done' || value === 'canceled'
      const reopened = closed(data.from) && !closed(data.to)
      const status = BOT_ITEM_STATUSES.find((entry) => entry === data.to)
      // The owner's acceptance or Request changes, naming the delivery revision it decided.
      const decided = botItemDeliveryDecisionWords(data, t)
      // The destination's glyph: before its name, or after a close's words, which name it.
      const glyph = (className: string) =>
        status && statusGlyph ? (
          <BotItemStatusGlyph
            status={status}
            className={`${className} inline-block align-[-1px]`}
          />
        ) : null
      return (
        <>
          {by}{' '}
          {decided ??
            (data.to === 'done'
              ? t('bots.items.activity.closed', 'marked this done')
              : data.to === 'canceled'
                ? t('bots.items.activity.canceled', 'canceled this')
                : reopened
                  ? t('bots.items.activity.reopenedTo', 'reopened this to')
                  : t('bots.items.activity.moved', 'moved this to'))}
          {closed(data.to) || decided ? (
            glyph('ml-1')
          ) : (
            <>
              {' '}
              {glyph('mr-1')}
              <b className={BOT_ITEM_ACTOR}>{statusWord(data.to, t)}</b>
            </>
          )}
        </>
      )
    }
    case 'made':
      return (
        <>
          {by}{' '}
          {data.status === 'needs_you'
            ? t('bots.items.activity.madeNeedsYou', 'added this item as Needs you')
            : t('bots.items.activity.made', 'added this item')}
          <BotItemReplacesNote data={data} />
        </>
      )
    case 'linked': {
      const waits = linkedWaitsOnly(data)
      if (waits) {
        return <ItemWaitSetLine by={by} automations={waits} />
      }
      const words = Array.isArray(data.links) ? data.links.map(String) : []
      // The sentence is translated around its refs, which render with their own break points.
      const [before = '', after = ''] = t('bots.items.activity.linked', 'linked {{links}}', {
        links: LINKS_SLOT
      }).split(LINKS_SLOT)
      return (
        <>
          {by} {before}
          <BotItemLinkedRefs links={words} />
          {after}
        </>
      )
    }
    case 'reassigned': {
      const from = isSameBotItemActorAssignee(event.actor, botItemEventAssignee(data.from))
        ? ''
        : assigneeLabel(data.from, botNames, t, bot)
      const label = from
        ? t('bots.items.activity.reassignedFrom', 'reassigned this from {{from}} to', { from })
        : t('bots.items.activity.reassignedTo', 'reassigned this to')
      return (
        <>
          {by} {label} <b className={BOT_ITEM_ACTOR}>{assigneeLabel(data.to, botNames, t, bot)}</b>
        </>
      )
    }
    case 'snoozed':
      return (
        <>
          {by}{' '}
          {typeof data.until === 'number'
            ? t('bots.items.activity.snoozed', 'snoozed this until {{when}}', {
                when: formatBotItemSnoozeTime(data.until, event.at)
              })
            : t('bots.items.activity.snoozedBare', 'snoozed this')}
        </>
      )
    case 'wait_ended': {
      // The Activity list leaves out one it can't read.
      const ended = itemWaitEnded(data)
      return ended ? <ItemWaitEndedLine bot={bot} ended={ended} /> : null
    }
    case 'unsnoozed':
      // Ended early by a new question, a close or the owner's own move: the next line says which.
      return data.early ? (
        <>{t('bots.items.activity.snoozeEnded', 'Back from snooze early')}</>
      ) : (
        <>
          {by} {t('bots.items.activity.unsnoozed', 'unsnoozed this')}
        </>
      )
  }
}

function EventIcon({ event }: { event: BotItemEvent }): React.JSX.Element | null {
  switch (event.kind) {
    case 'made':
      return <Plus className="size-3" />
    case 'edited':
      return <Pencil className="size-3" />
    case 'linked':
      return <Link className="size-3" />
    case 'wait_ended':
      return <BotItemStatusGlyph status="waiting" />
    case 'snoozed':
      return <BotItemStatusGlyph status="snoozed" />
    case 'unsnoozed':
      return <AlarmClockOff className="size-3" />
    case 'reassigned':
      return <UserRoundPen className="size-3" />
    case 'status': {
      const status = BOT_ITEM_STATUSES.find((entry) => entry === event.data.to)
      return status ? <BotItemStatusGlyph status={status} /> : null
    }
    case 'commented':
      return null
  }
}

export const BOT_ITEM_EVENT_BODY =
  'text-[12.5px] leading-[1.45] text-muted-foreground [overflow-wrap:anywhere]'

export function BotItemEventCard({
  bot,
  item,
  event
}: {
  bot: Bot
  item: BotItem
  event: BotItemEvent
}): React.JSX.Element | null {
  const t = useTranslate()
  const botNames = useContext(BotItemDirectory)
  if (event.kind === 'wait_ended' && !itemWaitEnded(event.data)) {
    return null
  }
  if (isBotItemTextEdit(event)) {
    return <BotItemEditCard bot={bot} item={item} event={event} />
  }
  const name = eventActorName(event, item, botNames, t, bot)
  const knotport = event.actor.kind === 'knotport'
  const note = event.kind === 'status' || event.kind === 'reassigned' ? str(event.data.note) : ''
  const needsActorPrefix =
    !knotport &&
    (event.kind === 'wait_ended' || (event.kind === 'unsnoozed' && Boolean(event.data.early)))
  return (
    <div
      data-item-activity-event=""
      className="group/event relative flex min-w-0 flex-wrap items-start gap-x-2 rounded-md px-3 py-1 text-xs leading-[18px] text-muted-foreground transition-colors hover:bg-foreground/[0.04]"
    >
      <span className="flex h-5 w-5 shrink-0 items-center justify-center bg-[var(--bot-item-surface,var(--sidebar))] group-hover/event:bg-transparent">
        {knotport ? (
          <EventIcon event={event} />
        ) : (
          <BotItemActorAvatar bot={bot} actor={event.actor} name={name} />
        )}
      </span>
      <div className="min-w-0 flex-1 pt-px [overflow-wrap:anywhere]">
        {needsActorPrefix ? <b className={BOT_ITEM_ACTOR}>{name}</b> : null}
        {needsActorPrefix ? ' ' : null}
        <EventBody bot={bot} actorName={name} event={event} statusGlyph={!knotport} />
        {note && knotport ? `: ${note}` : null}
        {note && !knotport ? (
          <BotItemMarkdown
            text={note}
            className="mt-0.5 text-xs leading-[1.45] text-muted-foreground [overflow-wrap:anywhere]"
          />
        ) : null}
      </div>
      <span className="flex shrink-0 pt-px @max-[320px]/item-activity:basis-full @max-[320px]/item-activity:pl-7">
        <NativeChatMessageTimestamp
          timestamp={event.at}
          className="text-2xs leading-[18px] text-muted-foreground"
        />
      </span>
    </div>
  )
}
