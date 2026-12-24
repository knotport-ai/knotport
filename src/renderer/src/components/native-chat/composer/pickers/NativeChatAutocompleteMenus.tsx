import { Fragment, memo, useContext, useEffect, useRef, useState } from 'react'
import { ChevronRight, RotateCcw } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import {
  NativeChatMentionOption,
  NativeChatUnavailableMentions,
  groupNativeChatMentionValues,
  nativeChatMentionAnnouncement,
  nativeChatMentionEmptyText,
  nativeChatMentionTitle
} from '../../NativeChatMentionOption'
import { PickerGroupHeading } from '../../NativeChatPickerGroupHeading'
import {
  nativeChatSlashAliasMatch,
  nativeChatSlashCommandGroup
} from '../../../../../../shared/native-chat/input/commands/native-chat-slash-command-groups'
import { SkillCommandIcon, slashCommandIcon } from './native-chat-slash-command-icons'
import { NativeChatRoomContext } from '../../native-chat-room-context'
import type { ComposerAutocomplete } from '../../../../../../shared/native-chat/input/composer/native-chat-composer-autocomplete'
import type { NativeChatPickerItem } from '../../../../../../shared/native-chat/input/composer/native-chat-picker-items'
import type { NativeChatMentionFiles } from './use-native-chat-mention-files'
import { nativeChatMentionValue } from '../native-chat-composer-types'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import {
  getPickerAnnotation,
  pickerArgumentLabel,
  scopeLabel,
  PickerCommandRowContent,
  PickerKeyHints,
  PickerListbox,
  PickerOptionButton,
  PickerStatus,
  SLASH_PICKER_MAX_HEIGHT
} from './NativeChatPickerParts'
import { NativeChatMentionChatList } from './NativeChatMentionChatList'
import { cn } from '@/lib/class-names'
import { localizeSlashCommandDescription } from './native-chat-slash-command-descriptions'
import { nativeChatPickerEmptyText } from './native-chat-picker-empty-text'

export const NativeChatPickerMenu = memo(function NativeChatPickerMenu({
  autocomplete,
  activeIndex,
  listboxId,
  onChoose,
  onRetry
}: {
  autocomplete: Extract<ComposerAutocomplete, { mode: 'slash' }>
  activeIndex: number
  listboxId: string
  onChoose: (item: NativeChatPickerItem) => void
  onRetry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  useUiLanguageRevision()
  const activeItemRef = useRef<HTMLButtonElement | null>(null)
  const commands = autocomplete.items.filter(
    (item): item is Extract<NativeChatPickerItem, { kind: 'command' }> => item.kind === 'command'
  )
  const skills = autocomplete.items.filter(
    (item): item is Extract<NativeChatPickerItem, { kind: 'skill' }> => item.kind === 'skill'
  )

  // Keyed by the rows, not the array: a re-render with the same rows keeps where the wheel left the list.
  const rowsKey = autocomplete.items.map((item) => item.id).join('\n')
  useEffect(() => {
    activeItemRef.current?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex, rowsKey])

  const hasSkillStatus =
    autocomplete.skillStatus === 'loading' || autocomplete.skillStatus === 'error'
  // The full list reads in groups; once a name is typed only the matches remain, without headings.
  const browsing = autocomplete.prefix === '/' && autocomplete.query === ''
  const showSkillsHeading =
    browsing && autocomplete.grouped && (skills.length > 0 || hasSkillStatus)
  const noMatches =
    autocomplete.skillStatus === 'ready' && commands.length === 0 && skills.length === 0
  const checkingSkills = noMatches && autocomplete.skillsChecking && autocomplete.skillsEnabled
  const emptyText = noMatches ? nativeChatPickerEmptyText(autocomplete, t, checkingSkills) : null
  const collision = commands.find((item) => item.skillCollision)
  const duplicate = skills.find((item) => item.sources.length > 1)
  // One sentence for the line and the screen reader, so the two never disagree.
  const skillErrorText =
    autocomplete.skillErrorKind === 'unavailable'
      ? t(
          'components.native-chat.composer.skillsUnavailableHost',
          "Skills can't be listed in SSH chats"
        )
      : t('components.native-chat.composer.skillsLoadFailed', "Couldn't load skills")

  let optionIndex = 0
  return (
    <PickerListbox id={listboxId} maxHeight={SLASH_PICKER_MAX_HEIGHT} footer={<PickerKeyHints />}>
      {commands.map((item, at) => {
        const index = optionIndex++
        const group = nativeChatSlashCommandGroup(item.name)
        const heading =
          browsing && (at === 0 || nativeChatSlashCommandGroup(commands[at - 1].name) !== group)
        return (
          <Fragment key={item.id}>
            {heading ? <PickerGroupHeading kind={group} /> : null}
            <PickerOption
              item={item}
              query={autocomplete.query}
              index={index}
              activeIndex={activeIndex}
              listboxId={listboxId}
              activeItemRef={activeItemRef}
              onChoose={onChoose}
            />
          </Fragment>
        )
      })}
      {showSkillsHeading ? <PickerGroupHeading kind="skills" /> : null}
      {autocomplete.skillStatus === 'loading' ? (
        <PickerStatus busy>
          {t('components.native-chat.composer.loadingSkills', 'Loading skills...')}
        </PickerStatus>
      ) : null}
      {autocomplete.skillStatus === 'error' ? (
        <PickerStatus>
          <span className="min-w-0 flex-1">{skillErrorText}</span>
          {autocomplete.skillErrorKind !== 'unavailable' ? (
            <button
              type="button"
              onPointerDown={(event) => event.preventDefault()}
              onClick={onRetry}
              className="flex shrink-0 items-center gap-1 rounded-sm px-1.5 py-0.5 text-foreground hover:bg-accent hover:text-accent-foreground"
            >
              <RotateCcw className="size-3" />
              {t('components.native-chat.composer.retrySkills', 'Retry')}
            </button>
          ) : null}
        </PickerStatus>
      ) : null}
      {skills.map((item) => {
        const index = optionIndex++
        return (
          <PickerOption
            key={item.id}
            item={item}
            query={autocomplete.query}
            index={index}
            activeIndex={activeIndex}
            listboxId={listboxId}
            activeItemRef={activeItemRef}
            onChoose={onChoose}
          />
        )
      })}
      {noMatches ? <PickerStatus busy={checkingSkills}>{emptyText}</PickerStatus> : null}
      <div aria-live="polite" className="sr-only">
        {autocomplete.skillStatus === 'loading'
          ? t('components.native-chat.composer.loadingSkills', 'Loading skills...')
          : autocomplete.skillStatus === 'error'
            ? skillErrorText
            : emptyText
              ? emptyText
              : autocomplete.skillsEnabled
                ? [
                    t('components.native-chat.composer.skillsLoaded', 'Skills loaded'),
                    collision
                      ? getPickerAnnotation(collision, t)
                      : duplicate
                        ? getPickerAnnotation(duplicate, t)
                        : null
                  ]
                    .filter(Boolean)
                    .join('. ')
                : ''}
      </div>
    </PickerListbox>
  )
})

function PickerOption({
  item,
  query,
  index,
  activeIndex,
  listboxId,
  activeItemRef,
  onChoose
}: {
  item: NativeChatPickerItem
  query: string
  index: number
  activeIndex: number
  listboxId: string
  activeItemRef: React.MutableRefObject<HTMLButtonElement | null>
  onChoose: (item: NativeChatPickerItem) => void
}): React.JSX.Element {
  const t = useTranslate()
  const selected = index === activeIndex
  const annotation = getPickerAnnotation(item, t)
  const description =
    item.kind === 'command'
      ? localizeSlashCommandDescription(item.name, item.description)
      : item.description
  const alias = item.kind === 'command' ? nativeChatSlashAliasMatch(item, query) : null
  const detail = [description, annotation].filter(Boolean).join(' · ')
  return (
    <PickerOptionButton
      id={`${listboxId}-option-${index}`}
      selected={selected}
      activeItemRef={activeItemRef}
      title={detail ? `${item.token} · ${detail}` : item.token}
      onChoose={() => onChoose(item)}
    >
      <PickerCommandRowContent
        icon={item.kind === 'skill' ? SkillCommandIcon : slashCommandIcon(item.name)}
        token={item.token}
        argument={
          alias
            ? t('components.native-chat.composer.palette.alsoAlias', 'also /{{alias}}', { alias })
            : pickerArgumentLabel(item.argumentHint)
        }
        description={detail || null}
        selected={selected}
        trailing={
          item.kind === 'skill' ? (
            <span className="shrink-0 text-2xs text-muted-foreground">
              {scopeLabel(item.sources[0]?.sourceKind, t)}
            </span>
          ) : null
        }
      />
    </PickerOptionButton>
  )
}

export const NativeChatMentionMenu = memo(function NativeChatMentionMenu({
  mention,
  activeIndex,
  listboxId,
  onChoose,
  onHover
}: {
  mention: NativeChatMentionFiles
  activeIndex: number
  listboxId: string
  onChoose: (path: string) => void
  onHover?: (index: number) => void
}): React.JSX.Element {
  const t = useTranslate()
  useUiLanguageRevision()
  const activeItemRef = useRef<HTMLButtonElement | null>(null)
  const { files } = mention
  const room = useContext(NativeChatRoomContext)
  const selectedIndex = Math.min(activeIndex, files.length - 1)
  const chats = room?.chats
  const drilled = chats?.drill.open ?? null

  useEffect(() => {
    activeItemRef.current?.scrollIntoView({ block: 'nearest' })
  }, [selectedIndex, mention.files, drilled, chats?.drill.activeIndex])

  // A bot's chats are read once its row has been highlighted or hovered a moment.
  const memberOf = (value: string) =>
    room?.mentions.find((mention) => nativeChatMentionValue(mention) === value) ??
    room?.agents?.find((mention) => nativeChatMentionValue(mention) === value)
  const matchOf = (value: string) => room?.matches?.find((match) => match.value === value)
  const [hovered, setHovered] = useState<string | null>(null)
  const highlighted = memberOf(files[selectedIndex] ?? '')?.id ?? null
  const prefetch = chats?.picker.prefetch
  useEffect(() => {
    const botId = hovered ?? highlighted
    if (!prefetch || !botId || drilled) {
      return
    }
    const timer = setTimeout(() => prefetch(botId), BOT_CHATS_PREFETCH_MS)
    return () => clearTimeout(timer)
  }, [prefetch, hovered, highlighted, drilled])

  if (chats && drilled) {
    const member = room?.mentions.find((entry) => entry.id === drilled.botId)
    const shown =
      chats.picker.shown?.botId === drilled.botId
        ? chats.picker.shown
        : {
            botId: drilled.botId,
            name: member?.name ?? '',
            avatar: member?.icon,
            chats: { status: 'loading' as const }
          }
    return (
      <PickerListbox id={listboxId}>
        <NativeChatMentionChatList
          shown={shown}
          filter={drilled.filter}
          activeIndex={chats.drill.activeIndex}
          listboxId={listboxId}
          activeItemRef={activeItemRef}
          onPick={chats.drill.pick}
          onBack={chats.drill.back}
          onRetry={chats.picker.retry}
        />
      </PickerListbox>
    )
  }

  const statusText =
    files.length > 0
      ? null
      : mention.loading
        ? t('components.native-chat.composer.loadingFiles', 'Loading files...')
        : mention.failed
          ? t('components.native-chat.composer.filesLoadFailed', "Couldn't load files")
          : room?.withFiles && room.unavailable.length > 0
            ? null
            : nativeChatMentionEmptyText(room !== null, room?.query)
  // The room's bots lead, then this chat's crew agents, then files, each under its heading.
  const { bots, agentCount, listed } = groupNativeChatMentionValues(
    files,
    room?.mentions,
    room?.agents
  )
  const recent = Math.min(room?.recentCount ?? 0, bots)
  const fileCount = files.length - listed
  const grouped = room?.withFiles === true && bots + room.unavailable.length > 0
  const botsHeaded = grouped || agentCount > 0 || recent > 0
  // Paused bots are listed in the Bots group too, so they keep its heading when no other bot matches.
  const pausedListed = grouped && (room?.unavailable.length ?? 0) > 0
  const headed = grouped || agentCount > 0
  const option = (path: string, index: number) => {
    const member = room ? memberOf(path) : undefined
    const selected = index === selectedIndex
    const opens = member?.id && chats?.picker.offers(member.id) ? member.id : null
    const row = (
      <PickerOptionButton
        key={path}
        id={`${listboxId}-option-${index}`}
        selected={selected}
        activeItemRef={activeItemRef}
        onChoose={() => onChoose(path)}
        onHover={room && onHover ? () => onHover(index) : undefined}
        onPointerEnter={member?.id ? () => setHovered(member.id ?? null) : undefined}
        title={room ? nativeChatMentionTitle(path, room.mentions) : undefined}
        // Room for the Chats action; important, as the row's own px-2 comes later in the CSS.
        className={cn(member && 'items-center', opens && '!pr-20')}
      >
        <NativeChatMentionOption
          value={path}
          member={member}
          match={room ? matchOf(path) : undefined}
        />
        {opens ? (
          <span className="sr-only">
            {t('components.native-chat.composer.chatsHint', 'Right arrow for chats')}
          </span>
        ) : null}
      </PickerOptionButton>
    )
    if (!opens || !chats) {
      return row
    }
    // Beside the option, never inside it, so the row stays one list option; → is the keyboard way.
    return (
      <div key={path} className="group/bot-row relative">
        {row}
        <button
          type="button"
          tabIndex={-1}
          aria-hidden
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => chats.drill.enter(opens)}
          className={cn(
            'absolute top-1/2 right-2 h-6 -translate-y-1/2 items-center gap-0.5 rounded-md px-1.5 text-xs text-muted-foreground hover:bg-background/60 hover:text-foreground',
            selected ? 'flex' : 'hidden group-hover/bot-row:flex'
          )}
        >
          {t('components.native-chat.composer.botChats', 'Chats')}
          <ChevronRight aria-hidden className="size-3" />
        </button>
      </div>
    )
  }
  // In a room the polite region counts what Enter can pick.
  return (
    <PickerListbox id={listboxId} maxHeight={room ? 296 : undefined}>
      {recent > 0 ? <PickerGroupHeading kind="recent" /> : null}
      <div className="flex flex-col gap-0.5" onPointerLeave={() => setHovered(null)}>
        {files.slice(0, recent).map(option)}
        {botsHeaded && (bots > recent || pausedListed) ? <PickerGroupHeading kind="bots" /> : null}
        {files.slice(recent, bots).map((path, index) => option(path, index + recent))}
      </div>
      {grouped ? <NativeChatUnavailableMentions room={room} /> : null}
      {agentCount > 0 ? <PickerGroupHeading kind="agents" /> : null}
      <div className="flex flex-col gap-0.5">
        {files.slice(bots, listed).map((path, index) => option(path, index + bots))}
      </div>
      {headed && files.length > listed ? <PickerGroupHeading kind="files" /> : null}
      <div className="flex flex-col gap-0.5">
        {files.slice(listed).map((path, index) => option(path, index + listed))}
      </div>
      {statusText ? (
        <PickerStatus>
          {mention.loading ? <LoadingSpinner className="size-3.5" /> : null}
          {statusText}
        </PickerStatus>
      ) : null}
      <div aria-live="polite" className="sr-only">
        {nativeChatMentionAnnouncement(
          room?.withFiles,
          bots,
          fileCount,
          statusText,
          mention.loading || mention.failed
        )}
      </div>
    </PickerListbox>
  )
})

/** How long a bot row stays highlighted or hovered before its chats are read. */
const BOT_CHATS_PREFETCH_MS = 150
