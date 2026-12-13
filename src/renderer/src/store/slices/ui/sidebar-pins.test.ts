// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { clearPersistedSidebarPins, readPersistedSidebarPins } from './sidebar-pins'
import { getDefaultUIState } from '../../../../../shared/knotport-profiles/constants'
import { UiUpdateFields } from '../../../../../shared/rpc-contract/client-ui/client-ui-params'
import { updatePersistedUI } from '../../../../../main/persistence/applying-settings/ui-state-update'
import { getPersistedUI } from '../../../../../main/persistence/applying-settings/ui-state-read'
import type { PersistedState } from '../../../../../shared/knotport-profiles/persisted-state-types'
import { normalizePinnedIds, togglePinnedId } from '../../../../../shared/sidebar-pins'
import type { BotChatTreeChat } from '../../../../../shared/bots/bot-chat-tree'
import { buildBotSidebarTree } from '../../../../../shared/bots/bot-sidebar-tree'
import { orderChatsTab } from '../../../../../shared/bots/bot-chat-tree-view'
import {
  botSidebarChatFoldTimes,
  OLDER_BOT_CHAT_AGE_MS,
  splitOlderBotSidebarChats
} from '../../../../../shared/bots/bot-sidebar-older-chats'
import { selectBotRowLine } from '../../../../../shared/bots/bot-row-line'
import { chatPaneKey } from '../../../../../shared/agent-session/view/chat-pane-address'
import {
  sortBotChatsWithPins,
  sortContactsWithPins,
  sortPinnedFirst
} from '@/components/sidebar/sidebar-pin-sorting'
import {
  preserveContactOrder,
  type ContactView,
  type PersonId
} from '@/components/people/people-view-model'
import { AccountIdSchema } from '../../../../../shared/conversations/people'

function makeChat(overrides: Partial<BotChatTreeChat> & { chatId: string }): BotChatTreeChat {
  return {
    title: overrides.chatId,
    origin: 'side',
    live: 'idle',
    lastActiveAt: 100,
    unread: false,
    closed: false,
    tab: true,
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0,
    ...overrides
  }
}

function makeContact(id: string, name: string, remark?: string | null): ContactView {
  return {
    id: AccountIdSchema.parse(id),
    name,
    remark: remark ?? null,
    handle: `@${name.toLowerCase()}`,
    face: { kind: 'generated', seed: id },
    presence: { kind: 'offline', lastSeenAt: null },
    agentsAllowed: false
  }
}

describe('sidebar pins persistence, hydration, and sorting', () => {
  beforeEach(() => {
    clearPersistedSidebarPins()
    useAppStore.setState(useAppStore.getInitialState(), true)
    Reflect.set(window, 'api', { ui: { set: vi.fn().mockResolvedValue(undefined) } })
  })

  afterEach(() => {
    clearPersistedSidebarPins()
    Reflect.deleteProperty(window, 'api')
  })

  it('toggles, deduplicates, persists via window.api.ui.set, mirrors to localStorage, and cleans up on removal', () => {
    const uiSet = vi.fn().mockResolvedValue(undefined)
    Reflect.set(window, 'api', { ui: { set: uiSet } })

    expect(normalizePinnedIds(['a', '', 'b', 'a', 42, null])).toEqual(['a', 'b'])
    expect(togglePinnedId(['local/ada', 'local/ada'], 'local/ada')).toEqual([])

    const store = useAppStore.getState()
    store.togglePinnedBot('local/ada')
    store.togglePinnedBot('local/grace')
    store.togglePinnedBotChat('chat-dev')
    store.togglePinnedContact('acct_1')
    store.togglePinnedGroup('group-1')

    expect(useAppStore.getState().pinnedBotIds).toEqual(['local/ada', 'local/grace'])
    expect(useAppStore.getState().pinnedBotChatIds).toEqual(['chat-dev'])
    expect(useAppStore.getState().pinnedContactIds).toEqual(['acct_1'])
    expect(useAppStore.getState().pinnedGroupIds).toEqual(['group-1'])
    expect(readPersistedSidebarPins()).toEqual({
      pinnedBotIds: ['local/ada', 'local/grace'],
      pinnedBotChatIds: ['chat-dev'],
      pinnedContactIds: ['acct_1'],
      pinnedGroupIds: ['group-1']
    })
    expect(uiSet).toHaveBeenCalledWith({ pinnedBotIds: ['local/ada'] })
    expect(uiSet).toHaveBeenCalledWith({ pinnedBotIds: ['local/ada', 'local/grace'] })
    expect(uiSet).toHaveBeenCalledWith({ pinnedBotChatIds: ['chat-dev'] })
    expect(uiSet).toHaveBeenCalledWith({ pinnedContactIds: ['acct_1'] })
    expect(uiSet).toHaveBeenCalledWith({ pinnedGroupIds: ['group-1'] })

    // Unpinning with an alias removes legacy/raw IDs cleanly too.
    useAppStore.getState().togglePinnedBot('local/ada', ['ada'])
    expect(useAppStore.getState().pinnedBotIds).toEqual(['local/grace'])

    // Deletion cleanup removes IDs from each pinned array.
    useAppStore.getState().removePinnedBot('local/grace', 'grace')
    useAppStore.getState().removePinnedBotChat('chat-dev')
    useAppStore.getState().removePinnedContact('acct_1')
    useAppStore.getState().removePinnedGroup('group-1')
    expect(useAppStore.getState().pinnedBotIds).toEqual([])
    expect(useAppStore.getState().pinnedBotChatIds).toEqual([])
    expect(useAppStore.getState().pinnedContactIds).toEqual([])
    expect(useAppStore.getState().pinnedGroupIds).toEqual([])
  })

  it('round-trips through RPC Zod validation, main PersistedUIState update/read, and renderer hydration', () => {
    const payload = {
      pinnedBotIds: ['local/b2', 'local/b1', 'local/b2', ''],
      pinnedBotChatIds: ['sess-dev', 'sess-test', 'sess-dev'],
      pinnedContactIds: ['acct_b', 'acct_a'],
      pinnedGroupIds: ['grp-2', 'grp-1', 'grp-2']
    }
    expect(UiUpdateFields.safeParse(payload).success).toBe(true)

    const state = { ui: getDefaultUIState() } as unknown as PersistedState
    const scheduleSave = vi.fn()
    const notifyUIChanged = vi.fn()
    updatePersistedUI(
      {
        state,
        removeRetainedBlob: vi.fn(),
        setActiveView: () => false,
        getUI: () => state.ui,
        scheduleSave,
        notifyUIChanged
      },
      payload
    )

    const persisted = getPersistedUI(state, 'terminal')
    expect(persisted.pinnedBotIds).toEqual(['local/b2', 'local/b1'])
    expect(persisted.pinnedBotChatIds).toEqual(['sess-dev', 'sess-test'])
    expect(persisted.pinnedContactIds).toEqual(['acct_b', 'acct_a'])
    expect(persisted.pinnedGroupIds).toEqual(['grp-2', 'grp-1'])
    expect(scheduleSave).toHaveBeenCalledTimes(1)

    useAppStore.getState().hydratePersistedUI(persisted, 'startup')
    expect(useAppStore.getState().pinnedBotIds).toEqual(['local/b2', 'local/b1'])
    expect(useAppStore.getState().pinnedBotChatIds).toEqual(['sess-dev', 'sess-test'])
    expect(useAppStore.getState().pinnedContactIds).toEqual(['acct_b', 'acct_a'])
    expect(useAppStore.getState().pinnedGroupIds).toEqual(['grp-2', 'grp-1'])
    expect(readPersistedSidebarPins().pinnedBotChatIds).toEqual(['sess-dev', 'sess-test'])
  })

  it('sorts pinned Bots and Groups first while preserving existing order within each partition', () => {
    const bots = [
      { id: 'local/a', name: 'Alpha' },
      { id: 'local/b', name: 'Beta' },
      { id: 'local/c', name: 'Gamma' },
      { id: 'local/d', name: 'Delta' }
    ]
    expect(sortPinnedFirst(bots, (b) => b.id, ['local/d', 'local/b']).map((b) => b.id)).toEqual([
      'local/b',
      'local/d',
      'local/a',
      'local/c'
    ])
  })

  it('keeps Home first, puts pinned Bot chats directly below Home, never folds them under older chats, and prioritizes them in idle preview', () => {
    const now = 10_000_000_000
    const oldTs = now - OLDER_BOT_CHAT_AGE_MS * 3
    const chats: BotChatTreeChat[] = [
      makeChat({ chatId: 'home', origin: 'home', lastActiveAt: now - 10 }),
      makeChat({ chatId: 'newest', title: 'Newest', lastActiveAt: now - 100 }),
      makeChat({ chatId: 'dev', title: 'dev', lastActiveAt: oldTs, tab: false }),
      makeChat({ chatId: 'old-1', title: 'old-1', lastActiveAt: oldTs }),
      makeChat({ chatId: 'old-2', title: 'old-2', lastActiveAt: oldTs })
    ]

    expect(sortBotChatsWithPins(chats, ['dev']).map((c) => c.chatId)).toEqual([
      'home',
      'dev',
      'newest',
      'old-1',
      'old-2'
    ])

    // Sidebar tree lists pinned chat even when tab: false, immediately below Home.
    const tree = buildBotSidebarTree({
      chats,
      workspaces: [],
      workspaceChats: {},
      foldOf: () => undefined,
      stepsOf: () => 0,
      activeLineId: null,
      pinnedChatIds: ['dev']
    })
    expect(tree.chats.map((v) => v.chat.chatId)).toEqual([
      'home',
      'dev',
      'newest',
      'old-1',
      'old-2'
    ])

    // Pinned chat is held out of "Show N older" even when older than 24h.
    const foldTimes = botSidebarChatFoldTimes(
      tree.chats.map((v) => v.chat),
      {
        focusedAt: new Map(),
        heldSessionIds: new Set(['dev']),
        heldLineIds: new Set(),
        readChats: chats,
        workspaces: [],
        workspaceChats: {},
        childrenOf: () => [],
        identityOf: (line: { id: string }) => line.id
      }
    )
    const split = splitOlderBotSidebarChats(tree.chats, foldTimes, now, null)
    expect(split.recent.map((v) => v.chat.chatId)).toEqual(['home', 'dev', 'newest'])
    expect(split.older.map((v) => v.chat.chatId)).toEqual(['old-1', 'old-2'])

    // Chats tab also keeps Home then pinned chats ahead of newer unpinned chats.
    expect(orderChatsTab(chats, ['dev']).map((c) => c.chatId)).toEqual([
      'home',
      'dev',
      'newest',
      'old-1',
      'old-2'
    ])

    // Collapsed bot row activity line prioritizes pinned chat when idle, without hiding live work.
    type Row = {
      paneKey: string
      updatedAt: number
      status: string
      live: boolean
      needsYou: boolean
    }
    const reader = {
      paneKey: (row: Row) => row.paneKey,
      subagent: () => false,
      live: (row: Row) => row.live,
      needsYou: (row: Row) => row.needsYou,
      updatedAt: (row: Row) => row.updatedAt,
      status: (row: Row) => row.status,
      at: (row: Row) => row.updatedAt
    }
    const idleLine = selectBotRowLine(
      {
        paused: false,
        rows: [
          {
            paneKey: chatPaneKey('newest'),
            updatedAt: now - 10,
            status: 'Unpinned newer reply',
            live: false,
            needsYou: false
          },
          {
            paneKey: chatPaneKey('dev'),
            updatedAt: oldTs,
            status: 'Pinned dev status',
            live: false,
            needsYou: false
          }
        ],
        chatSessionId: 'home',
        links: [],
        chats: [
          { paneKey: chatPaneKey('newest'), title: 'Newest' },
          { paneKey: chatPaneKey('dev'), title: 'dev' }
        ],
        waits: [],
        pinnedPaneKeys: new Set([chatPaneKey('dev')]),
        now
      },
      reader
    )
    expect(idleLine).toEqual({
      kind: 'activity',
      place: { source: null, label: 'dev' },
      text: 'Pinned dev status',
      at: oldTs
    })
  })

  it('sorts pinned People contacts first while preserving remark-edit order freeze', () => {
    const alice = makeContact('acct_11111111111111111111111111111111', 'Alice')
    const bob = makeContact('acct_22222222222222222222222222222222', 'Bob')
    const zoe = makeContact('acct_33333333333333333333333333333333', 'Zoe')

    const pinnedFirst = sortContactsWithPins([zoe, bob, alice], 'en', [zoe.id])
    expect(pinnedFirst.map((c) => c.name)).toEqual(['Zoe', 'Alice', 'Bob'])

    // Editing Zoe's remark while popover is open keeps frozen order intact (0px jump).
    const frozenOrder: readonly PersonId[] = pinnedFirst.map((c) => c.id)
    const renamedBob = { ...bob, remark: 'AAA Priority' }
    const nextSorted = sortContactsWithPins([zoe, renamedBob, alice], 'en', [zoe.id])
    expect(nextSorted.map((c) => c.id)).toEqual([zoe.id, bob.id, alice.id])
    expect(preserveContactOrder(nextSorted, frozenOrder).map((c) => c.id)).toEqual([
      zoe.id,
      alice.id,
      bob.id
    ])
  })
})
