// Right sidebar `Home` panel router for People 1:1 DMs and unified Group chats.
import { useMemo, useSyncExternalStore } from 'react'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { useNow } from '@/lib/window-activity/use-now'
import { useAppStore } from '@/store'
import type {
  ConversationId,
  GroupConversationView
} from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import { BotGroupMosaic, groupMosaicBots, groupMosaicPeople } from '../bots/BotGroupMosaic'
import { useUnifiedGroups } from '../bots/use-unified-groups'
import { getChatClientStore } from '../people/chat-client-store'
import { contactDisplayName, type ContactView } from '../people/people-view-model'
import { OnlinePresenceDot, PersonAvatar } from '../people/PersonAvatar'
import { offlinePresenceLine } from '../people/presence-line'
import { usePeople } from '../people/use-people'
import { ConversationHomeBody } from './ConversationHomeBody'

const EMPTY_SESSION_IDS: readonly string[] = []

export default function ConversationHomeSidebarPanel(): React.JSX.Element | null {
  const activeView = useAppStore((s) => s.activeView)
  const activeContactChat = useAppStore((s) => s.activeContactChat)
  const activeGroupChat = useAppStore((s) => s.activeGroupChat)

  if (activeView === 'contact-chat' && activeContactChat) {
    return (
      <ContactHomeSidebar
        key={`contact:${activeContactChat.accountId}:${activeContactChat.personId}`}
        accountId={activeContactChat.accountId}
        personId={activeContactChat.personId}
      />
    )
  }
  if (activeView === 'group-chat' && activeGroupChat) {
    return (
      <GroupHomeSidebar
        key={`group:${activeGroupChat.accountId}:${activeGroupChat.conversationId}`}
        accountId={activeGroupChat.accountId}
        conversationId={activeGroupChat.conversationId}
      />
    )
  }
  return null
}

function ContactHomeSidebar({
  accountId,
  personId
}: {
  accountId: AccountId
  personId: AccountId
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const { snapshot: peopleSnapshot } = usePeople()
  const person: ContactView | undefined =
    peopleSnapshot.kind === 'ready' && peopleSnapshot.accountId === accountId
      ? peopleSnapshot.contacts.find((c) => c.id === personId)
      : undefined
  const myName = peopleSnapshot.kind === 'ready' ? peopleSnapshot.myName : undefined
  const now = useNow(60_000, person?.presence.kind === 'offline')
  const chatStore = getChatClientStore()
  const chatSnapshot = useSyncExternalStore(chatStore.subscribe, chatStore.getSnapshot)
  const conversation =
    chatSnapshot.status === 'ready' && chatSnapshot.accountId === accountId
      ? (chatSnapshot.conversationsByPeer[personId] ?? null)
      : null
  const boundSessionIds =
    conversation?.id && chatSnapshot.status === 'ready' && chatSnapshot.accountId === accountId
      ? (chatSnapshot.botSessionIdsByConversation?.[conversation.id] ?? EMPTY_SESSION_IDS)
      : EMPTY_SESSION_IDS
  const allBots = useBots()
  const memberBots = useMemo(() => {
    const activeIds = new Set<string>(
      (conversation?.botMembers ?? [])
        .filter((b) => b.membershipState === 'active')
        .map((b) => b.botId)
    )
    return allBots.filter((bot) => activeIds.has(bot.id))
  }, [allBots, conversation?.botMembers])

  const displayName = person ? contactDisplayName(person) : personId
  const offlineSubtitle = person ? offlinePresenceLine(person.presence, now, locale, t) : null
  const fallbackSubtitle =
    offlineSubtitle ??
    (person?.handle ? person.handle : t('people.chat.directMessage', 'Direct message'))
  const tabScopeKey = `contact:${accountId}:${personId}`

  return (
    <ConversationHomeBody
      tabScopeKey={tabScopeKey}
      scopeKind="people"
      scopeId={personId}
      conversationId={conversation?.id}
      boundSessionIds={boundSessionIds}
      accountId={accountId}
      title={displayName}
      titleMark={person ? <OnlinePresenceDot online={person.presence.kind === 'online'} /> : null}
      subtitle={fallbackSubtitle}
      avatar={
        person ? (
          <PersonAvatar
            face={person.face}
            name={displayName}
            className="size-8 rounded-lg text-xs"
          />
        ) : (
          <div className="flex size-8 items-center justify-center rounded-lg bg-muted text-xs font-semibold text-foreground">
            {displayName.slice(0, 1)}
          </div>
        )
      }
      memberBots={memberBots}
      botMembers={conversation?.botMembers}
      allBots={allBots}
      resolvePersonName={(id) => (id === accountId ? t('people.chat.you', 'You') : displayName)}
      personOf={(id) =>
        id === personId
          ? {
              name: displayName,
              avatarUrl: person?.face.kind === 'picture' ? person.face.src : null
            }
          : { name: myName ?? t('people.chat.you', 'You'), avatarUrl: null }
      }
      resolveBotName={(botId) =>
        conversation?.botMembers?.find((b) => b.botId === botId)?.displayName ??
        allBots.find((b) => b.id === botId)?.name ??
        botId
      }
    />
  )
}

function GroupHomeSidebar({
  accountId,
  conversationId
}: {
  accountId: AccountId
  conversationId: ConversationId
}): React.JSX.Element {
  const t = useTranslate()
  const { groups } = useUnifiedGroups()
  const group: GroupConversationView | null =
    groups.find((entry) => entry.id === conversationId) ?? null
  const chatStore = getChatClientStore()
  const chatSnapshot = useSyncExternalStore(chatStore.subscribe, chatStore.getSnapshot)
  const boundSessionIds =
    chatSnapshot.status === 'ready' && chatSnapshot.accountId === accountId
      ? (chatSnapshot.botSessionIdsByConversation?.[conversationId] ?? EMPTY_SESSION_IDS)
      : EMPTY_SESSION_IDS
  const allBots = useBots()
  const memberBots = useMemo(() => {
    const activeIds = new Set<string>(
      (group?.botMembers ?? []).filter((b) => b.membershipState === 'active').map((b) => b.botId)
    )
    return allBots.filter((bot) => activeIds.has(bot.id))
  }, [allBots, group?.botMembers])

  const title = group?.title ?? t('bots.groups.untitled', 'Group chat')
  const activePeopleCount = group?.members.filter((m) => m.membershipState === 'active').length ?? 0
  const activeBotsCount =
    group?.botMembers.filter((b) => b.membershipState === 'active').length ?? 0
  const subtitleParts: string[] = []
  if (activePeopleCount > 0) {
    subtitleParts.push(
      t('bots.groups.peopleCount', '{{count}} people', {
        count: activePeopleCount,
        defaultValue_one: '{{count}} person'
      })
    )
  }
  if (activeBotsCount > 0) {
    subtitleParts.push(
      t('bots.groups.botsCount', '{{count}} bots', {
        count: activeBotsCount,
        defaultValue_one: '{{count}} bot'
      })
    )
  }
  const fallbackSubtitle = subtitleParts.join(' · ') || t('bots.groups.groupChat', 'Group chat')
  const peopleTiles = group ? groupMosaicPeople(group.members) : []
  const mosaicBots = group ? groupMosaicBots(group.botMembers, memberBots) : memberBots
  const tabScopeKey = `group:${accountId}:${conversationId}`

  return (
    <ConversationHomeBody
      tabScopeKey={tabScopeKey}
      scopeKind="group"
      scopeId={conversationId}
      conversationId={conversationId}
      boundSessionIds={boundSessionIds}
      accountId={accountId}
      title={title}
      subtitle={fallbackSubtitle}
      avatar={
        <BotGroupMosaic
          members={mosaicBots}
          people={peopleTiles}
          className="size-8 shrink-0 rounded-lg"
        />
      }
      memberBots={memberBots}
      botMembers={group?.botMembers}
      allBots={allBots}
      resolvePersonName={(id) =>
        id === accountId
          ? t('people.chat.you', 'You')
          : (group?.members.find((m) => m.accountId === id)?.displayName ?? id)
      }
      personOf={(id) => {
        const member = group?.members.find((m) => m.accountId === id)
        return {
          name: member?.displayName || t('people.discussion.unknownPerson', 'Someone'),
          avatarUrl: member?.avatarUrl ?? null
        }
      }}
      resolveBotName={(botId) =>
        group?.botMembers.find((b) => b.botId === botId)?.displayName ??
        allBots.find((b) => b.id === botId)?.name ??
        botId
      }
    />
  )
}
