// An item's text edit in Activity, as one compact card: the editor's face and name with a pencil and the
// time, then one closed row per field it changed ("› Done means"). A row opens on click to the field's
// value before and after, so a long thread stays easy to scan. Every field of one edit shares its card;
// a yes-or-no change in the same edit (auto-close, self-closing) reads as a sentence above the rows.
import { useContext, useId, useState } from 'react'
import { ChevronRight, Pencil } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotItem, BotItemEvent } from '../../../../../shared/bots/bot-items'
import { botItemActorName } from '../../../../../shared/bots/bot-item-actor-name'
import {
  botItemFieldEdits,
  type BotItemFieldEdit,
  type BotItemTextField
} from '../../../../../shared/bots/bot-item-field-edits'
import { BotItemActivityCard, BotItemActorAvatar, BotItemDirectory } from './BotItemActivityCard'
import { flagChange, flagWords, type FlagChange } from './bot-item-event-flags'

/** Whether Activity shows this event as an edit card: an edit of at least one text field. */
export function isBotItemTextEdit(event: BotItemEvent): boolean {
  return event.kind === 'edited' && botItemFieldEdits(event.data).length > 0
}

/** The field's name as an edit sentence names it ("done means"); its row shows it capitalized. */
function fieldName(field: BotItemTextField, t: Translate): string {
  switch (field) {
    case 'title':
      return t('bots.items.field.title', 'title')
    case 'description':
      return t('bots.items.field.description', 'description')
    case 'doneMeans':
      return t('bots.items.field.doneMeansLower', 'done means')
  }
}

function editFlags(data: BotItemEvent['data']): FlagChange[] {
  const fields = typeof data.fields === 'object' && data.fields !== null ? data.fields : {}
  return Object.entries(fields).flatMap(([field, change]) => flagChange(field, change) ?? [])
}

/** One field's closed row; open, its value before (struck through) and after. */
function FieldDisclosure({
  edit,
  actorName
}: {
  edit: BotItemFieldEdit
  actorName: string
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const panelId = useId()
  const name = fieldName(edit.field, t)
  // Read out as the sentence it stands for: "Ada changed done means".
  const sentence = `${actorName} ${t('bots.items.activity.changed', 'changed {{field}}', { field: name })}`
  // An event that names the field without its values has nothing to open.
  const opens = edit.recorded && (edit.before !== null || edit.after !== null)
  return (
    <div data-item-edit-field={edit.field}>
      <button
        type="button"
        aria-expanded={opens ? open : undefined}
        aria-controls={opens && open ? panelId : undefined}
        disabled={!opens}
        aria-label={sentence}
        onClick={() => setOpen(!open)}
        className="flex h-6 w-full min-w-0 items-center gap-1 rounded-md px-1 text-left text-[12.5px] leading-[18px] text-foreground/85 outline-none transition-colors hover:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-default disabled:hover:bg-transparent"
      >
        <ChevronRight
          aria-hidden
          className={cn(
            'size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none',
            open && opens && 'rotate-90',
            !opens && 'opacity-0'
          )}
        />
        <span className="min-w-0 truncate first-letter:uppercase">{name}</span>
      </button>
      {open && opens ? (
        <div
          id={panelId}
          role="region"
          aria-label={sentence}
          className="mt-1 mb-0.5 ml-5 flex flex-col gap-1 rounded-lg bg-surface-inner px-2.5 py-2 text-[12.5px] leading-[1.45] whitespace-pre-wrap [overflow-wrap:anywhere] motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-top-1"
        >
          {edit.before !== null ? (
            <del className="text-muted-foreground decoration-muted-foreground/50">
              <span className="sr-only">{t('bots.items.activity.editBefore', 'Before')}: </span>
              {edit.before}
            </del>
          ) : null}
          {edit.after !== null ? (
            <ins className="text-foreground no-underline">
              <span className="sr-only">{t('bots.items.activity.editAfter', 'After')}: </span>
              {edit.after}
            </ins>
          ) : (
            <span className="text-muted-foreground italic">
              {t('bots.items.activity.editCleared', 'Cleared')}
            </span>
          )}
        </div>
      ) : null}
    </div>
  )
}

export function BotItemEditCard({
  bot,
  item,
  event
}: {
  bot: Bot
  item: BotItem
  event: BotItemEvent
}): React.JSX.Element {
  const t = useTranslate()
  const directory = useContext(BotItemDirectory)
  const name = botItemActorName(event, item, t, bot, directory)
  const flags = editFlags(event.data)
  return (
    <BotItemActivityCard
      data-item-activity-edit=""
      avatar={<BotItemActorAvatar bot={bot} actor={event.actor} name={name} />}
      name={name}
      at={event.at}
      tone={event.actor.kind === 'owner' ? 'owner' : 'bot'}
      tag={
        <Pencil
          role="img"
          aria-label={t('bots.items.activity.edited', 'Edited')}
          className="size-3 shrink-0 text-muted-foreground"
        />
      }
    >
      <div className="-mx-1 flex flex-col">
        {flags.map((flag) => (
          <p
            key={flag.field}
            className="px-1 text-[12.5px] leading-[1.45] text-muted-foreground [overflow-wrap:anywhere]"
          >
            {flagWords(flag, t)}
          </p>
        ))}
        {botItemFieldEdits(event.data).map((edit) => (
          <FieldDisclosure key={edit.field} edit={edit} actorName={name} />
        ))}
      </div>
    </BotItemActivityCard>
  )
}
