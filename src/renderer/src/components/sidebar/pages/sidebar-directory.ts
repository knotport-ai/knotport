// Everything the sidebar's pages list, as one kind of entry: what the favorites, the star picker and search show.
import { useMemo } from 'react'
import { toast } from 'sonner'
import { botErrorMessage } from '@/components/bots/bot-presentation'
import {
  botSidebarEntryKey,
  getHostKeyedBotSidebarEntries
} from '@/components/bots/bot-sidebar-entry-keys'
import { openBotFromSidebar } from '@/components/bots/open-bot-from-sidebar'
import { useUnifiedGroups } from '@/components/bots/use-unified-groups'
import { contactDisplayName, type ContactView } from '@/components/people/people-view-model'
import { usePeople } from '@/components/people/use-people'
import { sortContactsWithPins } from '@/components/sidebar/sidebar-pin-sorting'
import { useIntlLocale } from '@/i18n/use-translate'
import { revealConversationRow } from '@/attention/unread/reveal-conversation-row'
import { useBotHomeWorkspaces, useBots } from '@/lib/bot-catalog'
import { openBotGroup, selectActiveBotGroupRoomId } from '@/lib/bot-group-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import type { Bot } from '../../../../../shared/bot-types'
import { findBotGroupRoom, type BotGroup } from '../../../../../shared/bots/bot-group'
import type { GroupConversationView } from '../../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../../shared/conversations/people'
import {
  BOTS_GROUP_KEY,
  GROUPS_GROUP_KEY,
  PEOPLE_GROUP_KEY
} from '../../../../../shared/sidebar-list/sections/group-keys'
import { botStarKey, groupStarKey, personStarKey, roomStarKey } from './sidebar-star-keys'
import type { SidebarPage, SidebarStarKey } from '../../../../../shared/sidebar-list/sidebar-pages'
import {
  folderWorkspaceKey,
  getActiveSidebarWorkspaceId
} from '../../../../../shared/workspace/identity/workspace-scope'

export type SidebarDirectoryEntry = {
  star: SidebarStarKey
  page: SidebarPage
  name: string
} & (
  | { kind: 'bot'; bot: Bot }
  | { kind: 'person'; contact: ContactView; accountId: AccountId }
  | {
      kind: 'group'
      group: GroupConversationView
      accountId: AccountId | null
      bots: readonly Bot[]
    }
  | { kind: 'room'; group: BotGroup; bots: readonly Bot[] }
)

/** Bots, people and groups in the order of their pages. */
export function useSidebarDirectory(): readonly SidebarDirectoryEntry[] {
  const bots = useBots()
  const rooms = useBotGroups()
  const homes = useBotHomeWorkspaces(bots, rooms)
  const { snapshot } = usePeople()
  const { accountId, groups } = useUnifiedGroups()
  const pinnedContactIds = useAppStore((s) => s.pinnedContactIds)
  const locale = useIntlLocale()
  const ready = snapshot.kind === 'ready' ? snapshot : null
  return useMemo(() => {
    const moved = new Set(groups.flatMap((group) => group.folderWorkspaceId ?? []))
    const listed = getHostKeyedBotSidebarEntries(bots, rooms, homes)
    return [
      ...listed.flatMap((entry): SidebarDirectoryEntry[] =>
        entry.kind === 'bot'
          ? [
              {
                kind: 'bot',
                page: 'bots',
                star: botStarKey(entry.bot),
                name: entry.bot.name,
                bot: entry.bot
              }
            ]
          : []
      ),
      ...(ready
        ? sortContactsWithPins(ready.contacts, locale, pinnedContactIds).map(
            (contact): SidebarDirectoryEntry => ({
              kind: 'person',
              page: 'people',
              star: personStarKey(contact.id),
              name: contactDisplayName(contact),
              contact,
              accountId: ready.accountId
            })
          )
        : []),
      ...groups.map((group): SidebarDirectoryEntry => ({
        kind: 'group',
        page: 'groups',
        star: groupStarKey(group.id),
        name: group.title,
        group,
        accountId,
        bots
      })),
      ...listed.flatMap((entry): SidebarDirectoryEntry[] =>
        entry.kind === 'group' && !moved.has(entry.group.folderWorkspaceId)
          ? [
              {
                kind: 'room',
                page: 'groups',
                star: roomStarKey(entry.group),
                name: entry.group.name,
                group: entry.group,
                bots
              }
            ]
          : []
      )
    ]
  }, [bots, rooms, homes, ready, groups, accountId, pinnedContactIds, locale])
}

/** Opens the conversation the way its own row does. */
export function openSidebarDirectoryEntry(entry: SidebarDirectoryEntry): void {
  const store = useAppStore.getState()
  switch (entry.kind) {
    case 'bot':
      openBotFromSidebar(entry.bot, () => {})
      return
    case 'person':
      store.openContactChat({ accountId: entry.accountId, personId: entry.contact.id })
      return
    case 'group':
      if (entry.accountId) {
        store.openGroupChat({ accountId: entry.accountId, conversationId: entry.group.id })
      }
      return
    case 'room':
      void openBotGroup(entry.group).catch((error: unknown) => toast.error(botErrorMessage(error)))
  }
}

/** Scrolls the entry's row into view on its page and tints it briefly. */
export function revealSidebarDirectoryEntry(entry: SidebarDirectoryEntry, delayMs: number): void {
  const [list, attribute, id] =
    entry.kind === 'person'
      ? [PEOPLE_GROUP_KEY, 'data-person-row', entry.contact.id]
      : entry.kind === 'group'
        ? [GROUPS_GROUP_KEY, 'data-unified-group-row', entry.group.id]
        : entry.kind === 'bot'
          ? [BOTS_GROUP_KEY, 'data-bot-sidebar-entry', botSidebarEntryKey(entry.bot)]
          : [GROUPS_GROUP_KEY, 'data-bot-sidebar-entry', botSidebarEntryKey(entry.group)]
  revealConversationRow(list, attribute, id, (row) => flashRow(row, delayMs))
}

function flashRow(row: HTMLElement, delay: number): void {
  const surface = row.matches('[data-worktree-card-surface]')
    ? row
    : (row.querySelector<HTMLElement>('[data-worktree-card-surface]') ?? row)
  const tint = 'color-mix(in srgb, var(--color-theme-accent) 16%, transparent)'
  surface.animate?.(
    [
      { backgroundColor: 'transparent' },
      { backgroundColor: tint, offset: 0.15 },
      { backgroundColor: 'transparent' }
    ],
    { duration: 1200, delay, easing: 'ease-out' }
  )
}

/** Whether this conversation is the page in front. */
export function selectSidebarEntryActive(state: AppState, entry: SidebarDirectoryEntry): boolean {
  switch (entry.kind) {
    case 'person':
      return (
        state.activeView === 'contact-chat' &&
        state.activeContactChat?.accountId === entry.accountId &&
        state.activeContactChat.personId === entry.contact.id
      )
    case 'group':
      return (
        state.activeView === 'group-chat' &&
        state.activeGroupChat?.accountId === entry.accountId &&
        state.activeGroupChat.conversationId === entry.group.id
      )
    case 'room': {
      const roomId = state.activeView === 'terminal' ? selectActiveBotGroupRoomId(state) : null
      return roomId !== null && findBotGroupRoom([entry.group], roomId) !== null
    }
    case 'bot':
      return (
        state.activeView === 'terminal' &&
        selectActiveBotGroupRoomId(state) === null &&
        getActiveSidebarWorkspaceId(state.activeWorkspaceKey, state.activeWorktreeId) ===
          folderWorkspaceKey(entry.bot.folderWorkspaceId)
      )
  }
}
