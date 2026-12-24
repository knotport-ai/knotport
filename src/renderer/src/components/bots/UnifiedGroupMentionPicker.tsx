import { useMentionComposition } from '../people/composer/MentionComposerColumn'
import { Users } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import { botInitial } from '../../../../shared/bots/bot-avatar-fallback'
import type { GroupBotMemberView } from '../../../../shared/conversations/chat-view'
import { OnlinePresenceDot, PersonAvatar } from '../people/PersonAvatar'
import { usePeople } from '../people/use-people'
import { BotAvatar, BotAvatarTile } from './BotAvatar'
import { groupBotAvatarSrc, groupBotFaceSrc, personFaceOf } from './BotGroupMosaic'
import type { UnifiedGroupMentionCandidate } from './unified-group-mentions'
import { pickerRowClassName } from '../native-chat/composer/pickers/NativeChatPickerParts'
import { ComposerInlinePalette } from '../people/composer/ComposerInlinePalette'

const NO_GROUP_BOTS: readonly GroupBotMemberView[] = []

export function UnifiedGroupMentionPicker({
  status,
  candidates,
  activeIndex,
  localBots,
  groupBots = NO_GROUP_BOTS,
  onHoverIndex,
  onPick
}: {
  status?: React.ReactNode
  candidates: readonly UnifiedGroupMentionCandidate[]
  activeIndex: number
  localBots: readonly Bot[]
  groupBots?: readonly GroupBotMemberView[]
  onHoverIndex: (index: number) => void
  onPick: (candidate: UnifiedGroupMentionCandidate) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const { snapshot: peopleSnapshot } = usePeople()
  if (useMentionComposition()) {
    return null
  }
  const onlinePersonIds =
    peopleSnapshot.kind === 'ready'
      ? new Set(
          peopleSnapshot.contacts
            .filter((contact) => contact.presence.kind === 'online')
            .map((contact) => contact.id)
        )
      : null
  return (
    <>
      {candidates.length === 0 ? (
        status ? (
          <ComposerInlinePalette>{status}</ComposerInlinePalette>
        ) : (
          <p role="status" className="px-2 py-1.5 text-[11.5px] text-muted-foreground">
            {t('bots.search.noMatches', 'No matches')}
          </p>
        )
      ) : (
        <ComposerInlinePalette
          role="listbox"
          aria-label={t('bots.groups.mentionPickerLabel', 'Mention a member')}
          data-testid="unified-group-mention-picker"
        >
          {candidates.map((candidate, index) => {
            const selected = index === activeIndex
            const localBot =
              candidate.kind === 'bot' ? localBots.find((b) => b.id === candidate.botId) : undefined
            const groupBot =
              candidate.kind === 'bot'
                ? groupBots.find((b) => b.botId === candidate.botId)
                : undefined
            const ownerSubtitle =
              candidate.kind !== 'bot'
                ? null
                : candidate.isOwnedBySelf
                  ? t('people.chat.ownerYou', 'Owner · You')
                  : candidate.ownerName
                    ? t('bots.groups.ownerAttribution', 'Owner · {{owner}}', {
                        owner: candidate.ownerName
                      })
                    : t('bots.groups.yourBot', 'Your bot')
            const statusNote =
              candidate.kind !== 'bot'
                ? null
                : candidate.dimmedReason === 'muted'
                  ? t('bots.speaking.mutedHere', 'Muted here')
                  : candidate.dimmedReason === 'owner-only'
                    ? t('bots.groups.onlyOwnerCanMention', 'Only {{owner}} can mention it', {
                        owner: candidate.ownerName ?? t('bots.groups.botOwnerFallback', 'the owner')
                      })
                    : null
            const action =
              candidate.kind === 'bot' && candidate.needsInvite
                ? t('bots.groups.inviteMention', 'Invite & mention')
                : groupBot?.hostOnline === false
                  ? t('bots.groups.hostLastOffline', 'Last seen offline')
                  : null
            const note = [ownerSubtitle, statusNote, action].filter(Boolean).join(' · ') || null
            const label =
              candidate.kind === 'everyone'
                ? t('bots.groups.mentionEveryone', '@everyone')
                : `@${candidate.name}`
            return (
              <button
                key={candidate.key}
                type="button"
                role="option"
                aria-selected={selected}
                aria-disabled={candidate.disabled || undefined}
                disabled={candidate.disabled}
                data-mention-kind={candidate.kind}
                data-mention-key={candidate.key}
                data-mention-dimmed={candidate.dimmed ? 'true' : undefined}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => onHoverIndex(index)}
                onClick={() => onPick(candidate)}
                title={note ? `${label} · ${note}` : label}
                className={cn(
                  pickerRowClassName({
                    selected: selected && !candidate.disabled,
                    hoverTint: false
                  }),
                  candidate.disabled && 'cursor-not-allowed'
                )}
              >
                {candidate.kind === 'person' ? (
                  <PersonAvatar
                    face={personFaceOf(candidate.accountId, candidate.avatarUrl)}
                    name={candidate.name}
                    className="size-5 shrink-0 text-[9px]"
                  />
                ) : candidate.kind === 'bot' ? (
                  localBot ? (
                    <BotAvatar bot={localBot} className="size-5 shrink-0" />
                  ) : (
                    <BotAvatarTile
                      src={groupBot ? groupBotAvatarSrc(groupBot) : null}
                      fallbackSrc={groupBot ? groupBotFaceSrc(groupBot) : null}
                      fallback={botInitial(candidate.name)}
                      className="size-5 shrink-0 text-[9px]"
                    />
                  )
                ) : (
                  <span className="flex size-5 shrink-0 items-center justify-center rounded-[17%] bg-muted text-muted-foreground">
                    <Users className="size-3.5" />
                  </span>
                )}
                <span
                  className={cn(
                    'flex min-w-0 flex-1 items-center gap-1.5',
                    candidate.dimmed && 'opacity-55'
                  )}
                >
                  <span className="min-w-0 max-w-[55%] shrink-0 truncate font-medium text-foreground">
                    {label}
                  </span>
                  {candidate.kind === 'person' ? (
                    <OnlinePresenceDot
                      online={Boolean(onlinePersonIds?.has(candidate.accountId))}
                    />
                  ) : null}
                  {note ? (
                    <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                      {note}
                    </span>
                  ) : null}
                </span>
              </button>
            )
          })}
          {status}
        </ComposerInlinePalette>
      )}
    </>
  )
}
