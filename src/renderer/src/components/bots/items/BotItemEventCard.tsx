// One event in an item's Activity as a lightweight card-less row on the vertical timeline rail:
// avatar or event glyph in the 20 px rail column, muted 12 px sentence, optional note or edit diff,
// and timestamp. Keeps routine system events quiet so substantive comment/worker cards stand out.
import { useContext, useState } from 'react'
import { AlarmClockOff, ChevronRight, Link, Pencil, Plus, UserRoundPen } from 'lucide-react'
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
import { itemWaitEnded, linkedWaitsOnly } from '../../../../../shared/automations/item-wait-events'
import { botItemOwnerAssigneeLabel } from './BotItemAssigneeMenu'
import { botItemStatusName } from './bot-item-status-name'
import { BotItemDirectory, BotItemActorAvatar } from './BotItemActivityCard'
import { BotItemMarkdown } from './BotItemMarkdown'
import { BotItemStatusGlyph } from './BotItemStatusGlyph'
import { BotItemLinkedRefs } from './BotItemLinkedRefs'
import { ItemWaitEndedLine, ItemWaitSetLine } from './ItemWaitLines'
import { formatBotItemSnoozeTime } from './bot-item-snooze-time'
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

function fieldName(field: string, t: Translate): string {
  return field === 'doneMeans'
    ? t('bots.items.field.doneMeansLower', 'done means')
    : field === 'description'
      ? t('bots.items.field.description', 'description')
      : t('bots.items.field.title', 'title')
}

function Diff({ from, to }: { from: string; to: string }): React.JSX.Element {
  return (
    <span className="mt-0.5 flex flex-col gap-px border-l-2 border-border pl-2">
      {from ? <del className="text-muted-foreground">{from}</del> : null}
      {to ? <span className="text-foreground">{to}</span> : null}
    </span>
  )
}

/** "changed done means ›": the before and after open on click, in the card's body. */
function FieldChange({
  by,
  field,
  open,
  onToggle
}: {
  by: React.ReactNode
  field: string
  open: boolean
  onToggle: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <span className="block">
      {by}{' '}
      <button
        type="button"
        aria-expanded={open}
        className="inline-flex items-center gap-0.5 hover:text-foreground"
        onClick={onToggle}
      >
        {t('bots.items.activity.changed', 'changed {{field}}', { field: fieldName(field, t) })}
        <ChevronRight className={open ? 'size-3 rotate-90' : 'size-3'} />
      </button>
    </span>
  )
}

function editedFields(data: BotItemEvent['data']): [string, unknown][] {
  return Object.entries(typeof data.fields === 'object' && data.fields !== null ? data.fields : {})
}

type FlagChange = { field: 'autoClose' | 'selfClosing'; to: boolean }

/** The two yes-or-no fields an `edited` event carries: the owner letting the bot close the item, and
 *  the bot declaring it self-closing. */
function flagChange(field: string, change: unknown): FlagChange | null {
  if (field !== 'autoClose' && field !== 'selfClosing') {
    return null
  }
  const to = typeof change === 'object' && change !== null && 'to' in change ? change.to : null
  return typeof to === 'boolean' ? { field, to } : null
}

function flagWords({ field, to }: FlagChange, t: Translate): string {
  if (field === 'autoClose') {
    return to
      ? t('bots.items.activity.autoCloseGranted', 'let the bot close this once its work clears')
      : t('bots.items.activity.autoCloseTakenBack', 'took back letting the bot close this')
  }
  return to
    ? t(
        'bots.items.activity.selfClosingDeclared',
        'declared this self-closing: nothing to hand over'
      )
    : t('bots.items.activity.selfClosingWithdrawn', 'withdrew self-closing')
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
  openFields,
  onToggleField,
  statusGlyph = true
}: {
  bot: Bot
  actorName: string
  event: BotItemEvent
  openFields: ReadonlySet<string>
  onToggleField: (field: string) => void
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
      return (
        <>
          {editedFields(data).map(([field, change]) => {
            // The owner's grant and the bot's declaration read as sentences, not diffs.
            const flag = flagChange(field, change)
            return flag ? (
              <span key={field}>
                {by} {flagWords(flag, t)}
              </span>
            ) : (
              <FieldChange
                key={field}
                by={by}
                field={field}
                open={openFields.has(field)}
                onToggle={() => onToggleField(field)}
              />
            )
          })}
        </>
      )
    case 'status': {
      const closed = (value: unknown) => value === 'done' || value === 'canceled'
      const reopened = closed(data.from) && !closed(data.to)
      const status = BOT_ITEM_STATUSES.find((entry) => entry === data.to)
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
          {data.to === 'done' && data.cause === 'accept'
            ? t('bots.items.activity.accepted', 'accepted this and marked it done')
            : data.to === 'done'
              ? t('bots.items.activity.closed', 'marked this done')
              : data.to === 'canceled'
                ? t('bots.items.activity.canceled', 'canceled this')
                : reopened
                  ? t('bots.items.activity.reopenedTo', 'reopened this to')
                  : t('bots.items.activity.moved', 'moved this to')}
          {closed(data.to) ? (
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

function EditDiffs({
  event,
  openFields
}: {
  event: BotItemEvent
  openFields: ReadonlySet<string>
}): React.JSX.Element[] {
  const t = useTranslate()
  const diffs =
    event.kind === 'edited'
      ? editedFields(event.data).filter(
          ([field, change]) => openFields.has(field) && flagChange(field, change) === null
        )
      : []
  return diffs.map(([field, change]) => {
    const diff: { from?: unknown; to?: unknown } =
      typeof change === 'object' && change !== null ? change : {}
    // Each before and after under its field's name, so several read apart from their headings.
    return (
      <div key={field} className="mt-1 first:mt-0">
        <div className="text-xs text-muted-foreground first-letter:uppercase">
          {fieldName(field, t)}
        </div>
        <Diff from={str(diff.from)} to={str(diff.to)} />
      </div>
    )
  })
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
  const [openFields, setOpenFields] = useState<ReadonlySet<string>>(() => new Set())
  if (event.kind === 'wait_ended' && !itemWaitEnded(event.data)) {
    return null
  }
  const name = eventActorName(event, item, botNames, t, bot)
  const knotport = event.actor.kind === 'knotport'
  const note = event.kind === 'status' || event.kind === 'reassigned' ? str(event.data.note) : ''
  const needsActorPrefix =
    !knotport &&
    (event.kind === 'wait_ended' || (event.kind === 'unsnoozed' && Boolean(event.data.early)))
  const toggleField = (field: string): void => {
    const next = new Set(openFields)
    if (!next.delete(field)) {
      next.add(field)
    }
    setOpenFields(next)
  }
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
        <EventBody
          bot={bot}
          actorName={name}
          event={event}
          openFields={openFields}
          statusGlyph={!knotport}
          onToggleField={toggleField}
        />
        {note && knotport ? `: ${note}` : null}
        {note && !knotport ? (
          <BotItemMarkdown
            text={note}
            className="mt-0.5 text-xs leading-[1.45] text-muted-foreground [overflow-wrap:anywhere]"
          />
        ) : null}
        <EditDiffs event={event} openFields={openFields} />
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
