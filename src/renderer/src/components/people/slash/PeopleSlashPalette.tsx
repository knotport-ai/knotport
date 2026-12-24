// The `/` palette in People 1:1 and group chats: the Bot palette's surface, rows and keys, with a
// reason on every row that can't run here.
import { useId, useLayoutEffect, useRef } from 'react'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { Messages } from '@/components/icons/motion-line-icons'
import { cn } from '@/lib/class-names'
import type {
  PeopleSlashArgument,
  PeopleSlashCommandId,
  PeopleSlashUnavailableReason
} from '../../../../../shared/conversations/people-slash-commands'
import { PickerGroupHeading } from '../../native-chat/NativeChatPickerGroupHeading'
import {
  PickerCommandRowContent,
  PickerKeyHints,
  PickerListbox,
  PickerOptionButton,
  PickerStatus,
  SLASH_PICKER_MAX_HEIGHT
} from '../../native-chat/composer/pickers/NativeChatPickerParts'
import {
  SLASH_COMMAND_ICON_STROKE,
  slashCommandIcon
} from '../../native-chat/composer/pickers/native-chat-slash-command-icons'
import type { PeopleSlashMenu, PeopleSlashNote, PeopleSlashRow } from './use-people-slash-menu'

const PREFIX = 'people.chat.slash'

export function peopleSlashDescription(t: Translate, id: PeopleSlashCommandId): string {
  switch (id) {
    case 'ask':
      return t(`${PREFIX}.askDescription`, 'Ask a Bot in this chat')
    case 'delegate':
      return t(`${PREFIX}.delegateDescription`, 'Hand a tracked task to a Bot')
    case 'discuss':
      return t(`${PREFIX}.discussDescription`, 'Let two Bots talk it through')
    case 'summarize':
      return t(`${PREFIX}.summarizeDescription`, 'Recap and open decisions')
    case 'doc':
      return t(`${PREFIX}.docDescription`, 'Create or open a document')
    case 'private':
      return t(`${PREFIX}.privateDescription`, 'Switch to Private mode')
    case 'invite':
      return t(`${PREFIX}.inviteDescription`, 'Add people or Bots')
  }
}

function argumentLabel(t: Translate, argument: PeopleSlashArgument | null): string | null {
  switch (argument) {
    case 'question':
      return t(`${PREFIX}.argQuestion`, 'question')
    case 'task':
      return t(`${PREFIX}.argTask`, 'task')
    case 'topic':
      return t(`${PREFIX}.argTopic`, 'topic')
    case 'title':
      return t(`${PREFIX}.argTitle`, 'title')
    case null:
      return null
  }
}

export function peopleSlashReason(t: Translate, reason: PeopleSlashUnavailableReason): string {
  switch (reason) {
    case 'closed':
      return t(`${PREFIX}.reasonClosed`, 'This chat takes no messages now')
    case 'private-mode':
      return t(`${PREFIX}.reasonPrivateMode`, 'Not available in Private mode')
    case 'needs-bot':
      return t(`${PREFIX}.reasonNeedsBot`, 'Add a Bot to this chat first')
    case 'needs-second-bot':
      return t(`${PREFIX}.reasonNeedsSecondBot`, 'Needs a second Bot here')
    case 'needs-own-bot':
      return t(`${PREFIX}.reasonNeedsOwnBot`, 'Add one of your Bots here first')
    case 'needs-peer-bot':
      return t(`${PREFIX}.reasonNeedsPeerBot`, "Needs someone else's Bot here")
    case 'needs-local-bot':
      return t(`${PREFIX}.reasonNeedsLocalBot`, 'Set up a Bot on this computer first')
    case 'docs-checking':
      return t(`${PREFIX}.reasonDocsChecking`, 'Checking whether docs are on…')
    case 'docs-off':
      return t(`${PREFIX}.reasonDocsOff`, "Docs aren't on here")
    case 'cannot-invite':
      return t(`${PREFIX}.reasonCannotInvite`, "You can't add members here")
  }
}

function noteText(t: Translate, note: PeopleSlashNote, query = ''): React.ReactNode {
  switch (note) {
    case 'add-bot':
      return t(`${PREFIX}.noteAddBot`, 'Add a Bot to use these')
    case 'needs-topic':
      return t(`${PREFIX}.noteNeedsTopic`, 'Type a topic, then press Enter')
    case 'needs-title':
      return t(`${PREFIX}.noteNeedsTitle`, 'Type a title, then press Enter')
    case 'no-match':
      return (
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate">
            {t(`${PREFIX}.noteNoMatch`, 'No commands match “{{query}}”', { query })}
          </span>
          <span className="truncate text-muted-foreground/80">
            {t(`${PREFIX}.noteSendsAsMessage`, 'Enter sends it as a message')}
          </span>
        </span>
      )
  }
}

function PeopleSlashRowView({
  row,
  idPrefix,
  menu,
  activeItemRef
}: {
  row: PeopleSlashRow
  idPrefix: string
  menu: PeopleSlashMenu
  activeItemRef: React.MutableRefObject<HTMLButtonElement | null>
}): React.JSX.Element {
  const t = useTranslate()
  if (row.kind === 'heading') {
    return <PickerGroupHeading kind={row.heading} />
  }
  if (row.kind === 'note') {
    return (
      <PickerStatus className={cn(row.note === 'no-match' && 'py-2.25')}>
        {noteText(t, row.note, row.query)}
      </PickerStatus>
    )
  }
  const selected = menu.activeKey === row.key
  const optionProps = {
    id: `${idPrefix}-${row.key}`,
    selected,
    activeItemRef,
    onChoose: () => menu.choose(row),
    onHover: () => menu.hover(row.key)
  }
  if (row.kind === 'pair') {
    const label = `${row.pair.from.name} ↔ ${row.pair.to.name}`
    const owners = t(`${PREFIX}.pairOwners`, 'Yours and {{owner}}’s', {
      owner: row.pair.to.ownerName
    })
    return (
      <PickerOptionButton {...optionProps} title={`${label} · ${owners}`}>
        <Messages
          aria-hidden
          strokeWidth={SLASH_COMMAND_ICON_STROKE}
          className={cn('size-4 shrink-0', selected ? 'text-foreground' : 'text-muted-foreground')}
        />
        <span className="min-w-0 truncate font-medium">{label}</span>
        <span className="ml-auto shrink-0 pl-2 text-xs text-muted-foreground">{owners}</span>
      </PickerOptionButton>
    )
  }
  const { command, availability, alias } = row
  const description = availability.ready
    ? peopleSlashDescription(t, command.id)
    : peopleSlashReason(t, availability.reason)
  const argument = alias
    ? t('components.native-chat.composer.palette.alsoAlias', 'also /{{alias}}', { alias })
    : argumentLabel(t, command.argument)
  return (
    <PickerOptionButton
      {...optionProps}
      disabled={!availability.ready}
      title={`/${command.id} · ${description}`}
    >
      <PickerCommandRowContent
        icon={slashCommandIcon(command.id)}
        token={`/${command.id}`}
        argument={argument}
        description={description}
        selected={selected}
        muted={!availability.ready}
      />
    </PickerOptionButton>
  )
}

export function PeopleSlashPalette({ menu }: { menu: PeopleSlashMenu }): React.JSX.Element | null {
  const id = useId()
  const activeItemRef = useRef<HTMLButtonElement | null>(null)
  useLayoutEffect(() => {
    activeItemRef.current?.scrollIntoView({ block: 'nearest' })
  }, [menu.activeKey])
  if (!menu.open) {
    return null
  }
  return (
    <PickerListbox id={id} maxHeight={SLASH_PICKER_MAX_HEIGHT} footer={<PickerKeyHints />}>
      {menu.rows.map((row) => (
        <PeopleSlashRowView
          key={row.key}
          row={row}
          idPrefix={id}
          menu={menu}
          activeItemRef={activeItemRef}
        />
      ))}
    </PickerListbox>
  )
}
