import { useConversationNotifications } from './conversation-notifications'
import { useLayoutEffect, useMemo } from 'react'
import { useBotHomeWorkspaces, useBots } from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { useAppStore } from '@/store'
import { usePeople } from '@/components/people/use-people'
import { useChatStoreSelection } from '@/components/people/use-chat-store-selection'
import { useBotChatTree } from '@/components/bots/use-bot-chat-tree'
import { getHostKeyedBotSidebarEntries } from '@/components/bots/bot-sidebar-entry-keys'
import { useListening } from '@/components/listening/listening-store'
import { chatPaneKey } from '../../../../shared/agent-session/view/chat-pane-address'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { useShallow } from 'zustand/react/shallow'
import { sortContactsWithPins, sortPinnedFirst } from '@/components/sidebar/sidebar-pin-sorting'
import { listBotSidebarEntries, pinBotSidebarEntries } from '@/components/bots/bot-sidebar-listing'
import { useBotHostOffline } from '@/lib/bot-host-views'
import {
  isSharedBotHost,
  useSharedBotHosts
} from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import { useIntlLocale } from '@/i18n/use-translate'
import { botUnreadTargets } from './bot-unread-targets'
import {
  CONVERSATION_TARGETS,
  conversationUnreadTargets,
  publishMessageCount,
  publishUnreadTargetOrder,
  publishUnreadTargets,
  sumUnreadTargets,
  type UnreadChatTarget
} from './message-counts'

/** A sidebar row's pill. */
function usePublishCount(key: string, count: number): void {
  useLayoutEffect(() => {
    publishMessageCount(key, count)
  }, [key, count])
  useLayoutEffect(() => () => publishMessageCount(key, 0), [key])
}

/** One source's unread conversations: the Chats badge, the Dock, and where the Chats icon jumps. */
function usePublishTargets(source: string, targets: readonly UnreadChatTarget[]): void {
  useLayoutEffect(() => {
    publishUnreadTargets(source, targets)
  }, [source, targets])
  useLayoutEffect(() => () => publishUnreadTargets(source, []), [source])
}

const NO_TARGETS: readonly UnreadChatTarget[] = []
const NOTHING_UNHEARD: Readonly<Record<string, number>> = {}

// Its own component, so a message arriving re-renders no bot's count.
function ConversationTargets(): null {
  const { snapshot } = usePeople()
  const locale = useIntlLocale()
  const pinnedContactIds = useAppStore((s) => s.pinnedContactIds)
  const pinnedGroupIds = useAppStore((s) => s.pinnedGroupIds)
  const { accountId, conversationsByPeer, groups } = useChatStoreSelection((chat) => ({
    accountId: chat.status === 'ready' ? chat.accountId : null,
    conversationsByPeer: chat.status === 'ready' ? chat.conversationsByPeer : undefined,
    groups: chat.status === 'ready' ? chat.groups : undefined
  }))
  const people = snapshot.kind === 'ready' ? snapshot : null
  const contactIds = useMemo(
    () =>
      people
        ? sortContactsWithPins(people.contacts, locale, pinnedContactIds).map(({ id }) => id)
        : [],
    [people, locale, pinnedContactIds]
  )
  // Mid account switch the two reads can disagree; neither account's rows can open the other's chats.
  const switching = people !== null && accountId !== people.accountId
  const targets = useMemo(
    () =>
      accountId && conversationsByPeer && !switching
        ? conversationUnreadTargets(
            {
              accountId,
              conversationsByPeer,
              groups: sortPinnedFirst(groups ?? [], (group) => group.id, pinnedGroupIds)
            },
            contactIds
          )
        : NO_TARGETS,
    [accountId, conversationsByPeer, groups, switching, contactIds, pinnedGroupIds]
  )
  usePublishTargets(CONVERSATION_TARGETS, targets)
  return null
}

// Subscribe outside virtual rows so folding a section cannot drop its unread count.
function BotCount({
  bot,
  row,
  sharedSessions
}: {
  bot: Bot
  row: string
  sharedSessions: ReadonlySet<string>
}): null {
  const { chats, receipts } = useBotChatTree(bot)
  const offline = useBotHostOffline(bot.hostId)
  const pinnedBotChatIds = useAppStore((s) => s.pinnedBotChatIds)
  const unheard = useListening(
    useShallow((s) =>
      bot.hostId === 'local'
        ? Object.fromEntries(
            Object.values(s.threads).flatMap((thread) =>
              thread.session.bot.id === bot.id && thread.unread > 0
                ? [[thread.session.id, thread.unread]]
                : []
            )
          )
        : NOTHING_UNHEARD
    )
  )
  const targets = useMemo(
    () =>
      botUnreadTargets({
        bot,
        entryKey: row,
        chats,
        receipts,
        pinnedChatIds: new Set(pinnedBotChatIds),
        offline,
        sharedSessions,
        unheard
      }),
    [bot, row, chats, receipts, pinnedBotChatIds, offline, sharedSessions, unheard]
  )
  // The row's pill and the badge read the same targets.
  usePublishCount(row, sumUnreadTargets(targets))
  usePublishTargets(row, targets)
  return null
}

function LegacyGroupCount({ group, row }: { group: BotGroup; row: string }): null {
  const panes = useMemo(
    () =>
      new Set(
        [group, ...(group.threads ?? [])].flatMap((room) =>
          room.members.map((member) => chatPaneKey(member.sessionId))
        )
      ),
    [group]
  )
  const count = useAppStore((s) => {
    let total = 0
    for (const key of panes) {
      if (s.unreadAgentCompletionPanes[key]) {
        total++
      }
    }
    return total
  })
  // Completed turns are Activity's finished turns, which the Dock already counts: a pill only, never a message.
  usePublishCount(row, count)
  return null
}

/** The sidebar's bot rows as Bot options and the Hosts filter list them. Hide sleeping leaves none out here:
 *  an unread bot is awake. Activity orders only the drawn list; the saved order stands in for it. */
function useListedBotEntries<E extends ReturnType<typeof getHostKeyedBotSidebarEntries>[number]>(
  entries: readonly E[]
): E[] {
  const view = useAppStore((s) => s.botSidebarView)
  const visibleHostIds = useAppStore((s) => s.botsVisibleHostIds)
  const pinnedBotIds = useAppStore((s) => s.pinnedBotIds)
  const pinnedGroupIds = useAppStore((s) => s.pinnedGroupIds)
  // Read so a share coming or going lists again.
  const sharedHosts = useSharedBotHosts()
  return useMemo(
    () =>
      pinBotSidebarEntries(
        listBotSidebarEntries(
          entries,
          { ...view, sortBy: view.sortBy === 'name' ? 'name' : 'manual' },
          visibleHostIds,
          (hostId) => sharedHosts.length > 0 && isSharedBotHost(hostId),
          () => ({ asleep: false, needsYou: false, activityAt: 0 })
        ),
        pinnedBotIds,
        pinnedGroupIds
      ),
    [entries, view, visibleHostIds, sharedHosts, pinnedBotIds, pinnedGroupIds]
  )
}

/**
 * Publishes each bot row's and legacy group row's unread count for the sidebar's pills, and every unread
 * conversation the sidebar lists (DM and group cursors, bots' own chats): the Chats badge, the count the
 * Dock and menu bar add to unread Activity, and the conversations a click on the Chats icon goes through.
 */
export function MessageUnreadSync(): React.JSX.Element {
  useConversationNotifications()
  const { groups, sessions } = useChatStoreSelection((chat) => ({
    sessions: chat.status === 'ready' ? chat.botSessionIdsByConversation : undefined,
    groups: chat.status === 'ready' ? chat.groups : undefined
  }))
  const bots = useBots()
  const legacy = useBotGroups()
  const sharedSessions = useMemo(() => {
    const ids = new Set<string>()
    for (const list of Object.values(sessions ?? {})) {
      for (const id of list ?? []) {
        ids.add(id)
      }
    }
    for (const group of legacy) {
      for (const room of [group, ...(group.threads ?? [])]) {
        for (const member of room.members) {
          ids.add(member.sessionId)
        }
      }
    }
    return ids
  }, [sessions, legacy])
  const homes = useBotHomeWorkspaces(bots, legacy)
  const entries = useMemo(() => {
    const migrated = new Set(groups?.map((g) => g.folderWorkspaceId))
    return getHostKeyedBotSidebarEntries(
      bots,
      legacy.filter((g) => !migrated.has(g.folderWorkspaceId)),
      homes
    )
  }, [bots, legacy, homes, groups])
  const listed = useListedBotEntries(entries)
  useLayoutEffect(() => {
    publishUnreadTargetOrder([CONVERSATION_TARGETS, ...listed.map(({ id }) => id)])
  }, [listed])
  return (
    <>
      <ConversationTargets />
      {listed.map((entry) =>
        entry.kind === 'bot' ? (
          <BotCount sharedSessions={sharedSessions} key={entry.id} row={entry.id} bot={entry.bot} />
        ) : (
          <LegacyGroupCount key={entry.id} row={entry.id} group={entry.group} />
        )
      )}
    </>
  )
}
