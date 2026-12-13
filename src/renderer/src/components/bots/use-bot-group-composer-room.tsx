import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { Users } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import { botInitial } from '../../../../shared/bots/bot-avatar-fallback'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import {
  botGroupSingleRecipient,
  remoteMemberKey
} from '../../../../shared/bots/bot-group-mentions'
import { botGroupMemberSpeaking } from '../../../../shared/bots/bot-group-speaking'
import type { GroupConversationView } from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import type {
  NativeChatComposerRoom,
  NativeChatRoomMention
} from '../native-chat/composer/native-chat-composer-types'
import { subscribeToNativeChatComposerDraft } from '../native-chat/drafts/native-chat-composer-draft-store'
import { readNativeChatDraftCache } from '../native-chat/drafts/native-chat-draft-views'
import { PersonAvatar } from '../people/PersonAvatar'
import { BotAvatar, BotAvatarTile } from './BotAvatar'
import { personFaceOf } from './BotGroupMosaic'
import { buildUnifiedGroupMentionCandidates } from './unified-group-mentions'

/** The group composer's room: `@` lists members (people first, then strictly invited bots),
 *  a muted or owner-only one dimmed, and who would answer the current draft. */
export function useBotGroupComposerRoom(
  draftScope: string,
  group: BotGroup | undefined,
  bots: readonly Bot[],
  unifiedGroup?: GroupConversationView | null,
  accountId?: AccountId | null
): {
  room: NativeChatComposerRoom | undefined
  mentionNames: string[]
  recipientId: string | null
} {
  const t = useTranslate()
  const subscribeDraft = useCallback(
    (listener: () => void) => subscribeToNativeChatComposerDraft(draftScope, listener),
    [draftScope]
  )
  // Model and permission controls belong to one bot, so they show only while exactly one would answer.
  const recipientId = useSyncExternalStore(subscribeDraft, () =>
    group ? botGroupSingleRecipient(readNativeChatDraftCache(draftScope), group, bots) : null
  )
  // This computer's members, then bots on paired computers as the room saved them.
  const memberBots = useMemo(
    () => [
      ...bots
        .filter(
          (bot) =>
            bot.hostId === group?.hostId && group.members.some((member) => member.botId === bot.id)
        )
        .map((bot) => ({ bot, memberId: bot.id })),
      ...(group?.remoteMembers ?? []).map((member) => ({
        bot: {
          id: member.botId,
          hostId: `runtime:${member.environmentId}` as const,
          name: member.name,
          avatar: member.avatar
        },
        memberId: remoteMemberKey(member)
      }))
    ],
    [bots, group]
  )
  const unifiedCandidates = useMemo(
    () =>
      unifiedGroup ? buildUnifiedGroupMentionCandidates(unifiedGroup, accountId ?? null, '') : null,
    [unifiedGroup, accountId]
  )
  // Keyed by the names so transcript markdown keeps its extension across transcript polls.
  const namesKey = unifiedCandidates
    ? unifiedCandidates
        .filter((c) => c.kind !== 'everyone')
        .map((c) => c.name)
        .join('\n')
    : memberBots.map(({ bot }) => bot.name).join('\n')
  const mentionNames = useMemo(() => (namesKey ? namesKey.split('\n') : []), [namesKey])
  const room = useMemo<NativeChatComposerRoom | undefined>(() => {
    if (unifiedCandidates) {
      const mentions: NativeChatRoomMention[] = unifiedCandidates.map((candidate) => {
        if (candidate.kind === 'person') {
          return {
            name: candidate.name,
            key: candidate.key,
            recentKey: candidate.key,
            icon: (
              <PersonAvatar
                face={personFaceOf(candidate.accountId, candidate.avatarUrl)}
                name={candidate.name}
                className="size-5 shrink-0 text-[9px]"
              />
            )
          }
        }
        if (candidate.kind === 'everyone') {
          return {
            name: 'everyone',
            icon: <Users className="size-4 shrink-0 text-muted-foreground" />
          }
        }
        const localBot = bots.find((b) => b.id === candidate.botId)
        const ownerTag = candidate.ownerName
          ? t('bots.groups.ownersShort', '{{owner}}’s', { owner: candidate.ownerName })
          : undefined
        const note =
          candidate.dimmedReason === 'muted'
            ? t('bots.speaking.mutedHere', 'Muted here')
            : candidate.dimmedReason === 'owner-only'
              ? t('bots.groups.onlyOwnerCanMention', 'Only {{owner}} can mention it', {
                  owner: candidate.ownerName ?? t('bots.groups.botOwnerFallback', 'the owner')
                })
              : ownerTag
        return {
          name: candidate.name,
          key: candidate.key,
          id: candidate.botId,
          recentKey: candidate.key,
          icon: localBot ? (
            <BotAvatar bot={localBot} className="size-5 shrink-0" />
          ) : (
            <BotAvatarTile
              src={null}
              fallback={botInitial(candidate.name)}
              className="size-5 shrink-0 text-[9px]"
            />
          ),
          ...(note ? { note } : {}),
          ...(candidate.dimmed ? { dimmed: true as const } : {}),
          ...(candidate.disabled
            ? {
                unavailable: t('bots.groups.onlyOwnerCanMention', 'Only {{owner}} can mention it', {
                  owner: candidate.ownerName ?? t('bots.groups.botOwnerFallback', 'the owner')
                })
              }
            : {})
        }
      })
      return {
        mentions,
        placeholder: t('bots.groups.composerPlaceholder', 'Message the group, @ to mention a bot')
      }
    }
    return (
      group && {
        mentions: [
          ...memberBots.map(({ bot, memberId }) => ({
            name: bot.name,
            recentKey: botRefKey(bot),
            icon: <BotAvatar bot={bot} className="size-5 shrink-0" />,
            // Listed dimmed: naming it is fine, but wakes no one.
            ...(botGroupMemberSpeaking(group, memberId) === 'muted'
              ? { dimmed: true as const, note: t('bots.speaking.mutedHere', 'Muted here') }
              : {})
          })),
          {
            name: 'everyone',
            icon: <Users className="size-4 shrink-0 text-muted-foreground" />
          }
        ],
        placeholder: t('bots.groups.composerPlaceholder', 'Message the group, @ to mention a bot')
      }
    )
  }, [unifiedCandidates, bots, group, memberBots, t])
  return { room, mentionNames, recipientId }
}
