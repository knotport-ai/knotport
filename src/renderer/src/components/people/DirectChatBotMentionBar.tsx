// Anchored `@` Bot picker (own + peer-shared bots with owner tags) and first-bring permission prompt for 1:1 People DMs.
import { useMentionComposition } from './composer/MentionComposerColumn'
import { Bot as BotIcon, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import { botInitial } from '../../../../shared/bots/bot-avatar-fallback'
import type { BotMentionableByView } from '../../../../shared/conversations/chat-view'
import { botFaceSrc } from '../bots/bot-avatar-image'
import { BotAvatar, BotAvatarTile } from '../bots/BotAvatar'
import { BotDirectoryNotice } from './BotDirectoryNotice'
import {
  DirectBotMentionStatus,
  LocalFirstCloudSyncNote,
  type MentionDirectory
} from './DirectBotMentionStatus'
import type { DirectMentionCandidate } from './use-direct-chat-bot-mentions'
import { PreviewBotAvailabilityRows } from '../bots/PreviewBotAvailabilityRows'
import { usePreviewBotEnrollment } from '../bots/PreviewBotPeopleAccess'

function DirectMentionAvatar({
  candidate
}: {
  candidate: DirectMentionCandidate
}): React.JSX.Element {
  if (candidate.localBot) {
    return <BotAvatar bot={candidate.localBot} className="size-6 shrink-0" />
  }
  const desc = candidate.remoteBot?.avatarDescriptor
  const src =
    desc?.source === 'uploaded' && desc.uploadedAsset?.toLowerCase().startsWith('data:image/')
      ? desc.uploadedAsset
      : desc?.seed?.trim()
        ? botFaceSrc(desc.seed.trim())
        : botFaceSrc(candidate.botId)
  return (
    <BotAvatarTile
      src={src}
      fallback={botInitial(candidate.name)}
      className="size-6 shrink-0 text-2xs"
    />
  )
}

export function DirectChatBotMentionPopover({
  candidates,
  directoryStatus,
  query,
  selectedIndex,
  onHoverIndex,
  onSelect
}: {
  candidates: readonly DirectMentionCandidate[]
  directoryStatus?: MentionDirectory
  query?: string
  selectedIndex: number
  onHoverIndex: (index: number) => void
  onSelect: (candidate: DirectMentionCandidate) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const preview = usePreviewBotEnrollment()
  const activeIndex = Math.min(selectedIndex, candidates.length - 1)
  return (
    <div
      data-testid="direct-chat-bot-mention-picker"
      className="empty:hidden knotport-popover-glass scrollbar-sleek mb-1.5 max-h-52 overflow-y-auto rounded-xl p-1 text-popover-foreground"
    >
      {candidates.length > 0 ? (
        <div
          role="listbox"
          aria-label={t('people.chat.mentionOwnBotLabel', 'Mention one of your bots')}
        >
          <div className="px-2 py-1 text-2xs font-semibold text-muted-foreground" aria-hidden>
            {t('people.chat.agentsSection', 'Agents')}
          </div>
          {candidates.map((candidate, index) => {
            const selected = index === activeIndex
            const ownerTag = candidate.isOwn
              ? t('people.chat.ownerYou', 'Owner · You')
              : t('bots.groups.ownerAttribution', 'Owner · {{owner}}', {
                  owner: candidate.ownerName ?? ''
                })
            const subtitle = candidate.accountHosted
              ? t('bots.previewPeople.originalHost', 'Runs on its original installation')
              : candidate.inChat
                ? `${ownerTag} · ${t('people.chat.botInChat', 'In this chat')}`
                : ownerTag
            return (
              <button
                key={`${candidate.isOwn ? 'own' : 'peer'}:${candidate.botId}`}
                type="button"
                role="option"
                aria-selected={selected}
                data-direct-bot-option={candidate.botId}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => onHoverIndex(index)}
                onClick={() => onSelect(candidate)}
                className={cn(
                  'flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors',
                  selected && 'bg-accent text-accent-foreground'
                )}
              >
                <DirectMentionAvatar candidate={candidate} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span className="truncate text-xs font-medium text-foreground">
                      @{candidate.name}
                    </span>
                    <span
                      className={cn(
                        'shrink-0 rounded-md px-1.5 py-0.5 text-3xs font-medium',
                        candidate.isOwn
                          ? 'bg-muted text-muted-foreground'
                          : 'bg-callout-note/12 text-callout-note'
                      )}
                    >
                      {candidate.isOwn ? t('people.chat.you', 'You') : candidate.ownerName}
                    </span>
                  </span>
                  <span className="truncate text-2xs text-muted-foreground">{subtitle}</span>
                </span>
              </button>
            )
          })}
        </div>
      ) : null}
      {candidates.length === 0 && directoryStatus ? (
        <DirectBotMentionStatus directory={directoryStatus} query={query} />
      ) : (
        <>
          <PreviewBotAvailabilityRows
            query={query}
            excludedIds={new Set(candidates.map((candidate) => candidate.botId))}
            retainFocus
          />
          {!preview && directoryStatus ? (
            <LocalFirstCloudSyncNote directory={directoryStatus} />
          ) : null}
        </>
      )}
    </div>
  )
}

export function DirectChatBotPermissionPrompt({
  personName,
  bot,
  busy = false,
  invitesOnSend = false,
  onChoose,
  onDismiss
}: {
  personName: string
  bot: Pick<Bot, 'id' | 'name' | 'avatar' | 'hostId'>
  busy?: boolean
  invitesOnSend?: boolean
  onChoose: (mentionableBy: BotMentionableByView) => void
  onDismiss: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      role="region"
      aria-label={t('people.chat.botPermissionLabel', 'Bot mention permission')}
      data-testid="direct-chat-bot-permission-prompt"
      className="knotport-popover-glass mb-1.5 flex flex-col gap-2 rounded-xl px-3 py-2.5 text-popover-foreground"
    >
      <div className="flex items-start gap-2">
        <BotAvatar bot={bot} className="mt-0.5 size-5 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="text-xs font-medium text-foreground">
            {invitesOnSend
              ? t('people.chat.botJoinsOnSend', '{{bot}} joins when you send this message.', {
                  bot: bot.name
                })
              : t(
                  'people.chat.allowPersonUseBot',
                  'Allow {{person}} to mention/use {{bot}} in this chat?',
                  { person: personName, bot: bot.name }
                )}
          </div>
          <div className="mt-0.5 flex items-center gap-1 text-2xs text-muted-foreground">
            <BotIcon className="size-3 shrink-0" aria-hidden />
            <span>
              {invitesOnSend
                ? t('people.chat.shareBotOptional', 'You can also let {{person}} mention it.', {
                    person: personName
                  })
                : t(
                    'people.chat.botPermissionHint',
                    'Choose who can wake this bot in your direct chat.'
                  )}
            </span>
          </div>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={busy}
          aria-label={t('people.chat.dismissBotPrompt', 'Dismiss')}
          onClick={onDismiss}
        >
          <X className="size-3" />
        </Button>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        {!invitesOnSend ? (
          <Button
            type="button"
            variant="secondary"
            size="xs"
            disabled={busy}
            data-bot-permission-choice="owner"
            onClick={() => onChoose('owner')}
          >
            {t('bots.groups.onlyICanMention', 'Only I can mention it')}
          </Button>
        ) : null}
        <Button
          type="button"
          variant="default"
          size="xs"
          disabled={busy}
          data-bot-permission-choice="members"
          onClick={() => onChoose('members')}
        >
          {t('people.chat.allowPersonToMention', 'Allow {{person}} to mention it', {
            person: personName
          })}
        </Button>
      </div>
    </div>
  )
}

export function DirectChatBotMentionOverlays({
  personName,
  firstBringBot,
  bringingBot,
  invitesOnSend,
  mentionOpen,
  matchingBots,
  query,
  directoryStatus,
  mentionIndex,
  onHoverIndex,
  onPickBot,
  onChoosePermission,
  onDismissPermission
}: {
  personName: string
  firstBringBot: Pick<Bot, 'id' | 'name' | 'avatar' | 'hostId'> | null
  bringingBot: boolean
  invitesOnSend?: boolean
  mentionOpen: boolean
  matchingBots: readonly DirectMentionCandidate[]
  query?: string
  directoryStatus?: MentionDirectory
  mentionIndex: number
  onHoverIndex: (index: number) => void
  onPickBot: (candidate: DirectMentionCandidate) => void
  onChoosePermission: (choice: BotMentionableByView) => void
  onDismissPermission: () => void
}): React.JSX.Element {
  const composing = useMentionComposition()
  return (
    <>
      {firstBringBot ? (
        <DirectChatBotPermissionPrompt
          personName={personName}
          bot={firstBringBot}
          busy={bringingBot}
          invitesOnSend={invitesOnSend}
          onChoose={onChoosePermission}
          onDismiss={onDismissPermission}
        />
      ) : null}
      {mentionOpen &&
      directoryStatus &&
      matchingBots.length > 0 &&
      (directoryStatus.botDirectoryOff ||
        (directoryStatus.botDirectoryBlock && directoryStatus.botDirectorySync !== 'failed')) ? (
        <BotDirectoryNotice
          off={directoryStatus.botDirectoryOff}
          blockedBy={directoryStatus.botDirectoryBlock}
          className="px-2 pb-1.5 text-2xs text-muted-foreground"
        />
      ) : null}
      {mentionOpen && !composing && (query !== undefined || matchingBots.length > 0) ? (
        <DirectChatBotMentionPopover
          candidates={matchingBots}
          directoryStatus={directoryStatus}
          query={query}
          selectedIndex={mentionIndex}
          onHoverIndex={onHoverIndex}
          onSelect={onPickBot}
        />
      ) : null}
    </>
  )
}
