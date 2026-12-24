import { useConversationNotifications } from './conversation-notifications'
import { useLayoutEffect, useMemo } from 'react'
import { useBotHomeWorkspaces, useBots } from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { useAppStore } from '@/store'
import { usePeople } from '@/components/people/use-people'
import { useChatStoreSelection } from '@/components/people/use-chat-store-selection'
import { useBotMuted } from '@/components/bots/use-chat-topics'
import { useBotOwnChatTree } from '@/components/bots/use-bot-chat-tree'
import { useBotChatInactiveOptions } from '@/components/bots/use-bot-inactive-history'
import { useBotHomeFrontTab } from '@/components/bots/use-bot-sidebar-older-chats'
import { getHostKeyedBotSidebarEntries } from '@/components/bots/bot-sidebar-entry-keys'
import { chatPaneKey } from '../../../../shared/agent-session/view/chat-pane-address'
import type { Bot } from '../../../../shared/bot-types'
import {
  botChatsUnreadMark,
  botUnreadListedChats
} from '../../../../shared/bots/bot-chat-unread-marks'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { UnreadRowMark } from '../../../../shared/unread/unread-contract'
import { useNow } from '@/lib/window-activity/use-now'
import type { BotGroup } from '../../../../shared/bots/bot-group'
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
  publishMutedHome,
  publishRowMark,
  publishSharedSessions,
  publishUnreadTargetOrder,
  publishUnreadTargets,
  type UnreadChatTarget
} from './message-counts'

/** A sidebar row's pill or dot. */
function usePublishMark(key: string, { count, dot }: UnreadRowMark): void {
  useLayoutEffect(() => {
    publishRowMark(key, { count, dot })
  }, [key, count, dot])
  useLayoutEffect(() => () => publishRowMark(key, { count: 0, dot: false }), [key])
}

/** One source's unread conversations: the Chats badge, the Dock, and where the Chats icon jumps. */
function usePublishTargets(source: string, targets: readonly UnreadChatTarget[]): void {
  useLayoutEffect(() => {
    publishUnreadTargets(source, targets)
  }, [source, targets])
  useLayoutEffect(() => () => publishUnreadTargets(source, []), [source])
}

const MUTE_CLOCK_MS = 60_000
const NO_TARGETS: readonly UnreadChatTarget[] = []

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
  // A mute can run out while nothing else changes.
  const timed = [...Object.values(conversationsByPeer ?? {}), ...(groups ?? [])].some(
    (conversation) => conversation?.mutedUntil
  )
  const now = useNow(MUTE_CLOCK_MS, timed)
  const targets = useMemo(
    () =>
      accountId && conversationsByPeer && !switching
        ? conversationUnreadTargets(
            {
              accountId,
              conversationsByPeer,
              groups: sortPinnedFirst(groups ?? [], (group) => group.id, pinnedGroupIds)
            },
            contactIds,
            now
          )
        : NO_TARGETS,
    [accountId, conversationsByPeer, groups, switching, contactIds, pinnedGroupIds, now]
  )
  usePublishTargets(CONVERSATION_TARGETS, targets)
  return null
}

// Subscribe outside virtual rows so folding a section cannot drop its unread count.
function BotCount({ bot, row }: { bot: Bot; row: string }): null {
  const { chats } = useBotOwnChatTree(bot)
  const offline = useBotHostOffline(bot.hostId)
  const muted = useBotMuted(bot)
  const homeId = folderWorkspaceKey(bot.folderWorkspaceId)
  useLayoutEffect(() => {
    publishMutedHome(homeId, muted)
    return () => publishMutedHome(homeId, false)
  }, [homeId, muted])
  const pinnedBotChatIds = useAppStore((s) => s.pinnedBotChatIds)
  const inactive = useBotChatInactiveOptions(bot, useBotHomeFrontTab(bot.folderWorkspaceId))
  const listed = useMemo(
    () =>
      botUnreadListedChats({
        bot,
        chats,
        pinnedChatIds: new Set(pinnedBotChatIds),
        inactive,
        offline
      }),
    [bot, chats, pinnedBotChatIds, inactive, offline]
  )
  const targets = useMemo(() => botUnreadTargets(bot, row, listed), [bot, row, listed])
  usePublishMark(row, botChatsUnreadMark(listed))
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
  const finished = useAppStore((s) =>
    [...panes].some((key) => Boolean(s.unreadAgentCompletionPanes[key]))
  )
  // Completed turns are Activity's, which the Dock already counts: a dot here, never a number the Chats
  // badge would have to leave out.
  usePublishMark(row, { count: 0, dot: finished })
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
  useLayoutEffect(() => publishSharedSessions(sharedSessions), [sharedSessions])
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
          <BotCount key={entry.id} row={entry.id} bot={entry.bot} />
        ) : (
          <LegacyGroupCount key={entry.id} row={entry.id} group={entry.group} />
        )
      )}
    </>
  )
}
