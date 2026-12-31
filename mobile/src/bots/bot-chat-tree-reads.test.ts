import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { publishWorkspaceViewChanges } from '@knotport/test-host/main/runtime/client/settings/runtime-workspace-view-change-events'
import { botChatFoldKey, type BotChatTreeChat } from '../../../src/shared/bots/bot-chat-tree'
import type { PersistedUIState } from '../../../src/shared/knotport-profiles/persisted-ui-state-types'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import type { RpcResponse } from '../transport/rpc/rpc-wire-types'
import { hostViewSettingsSchema } from '../host-screen/host-screen-reply-schema'
import { startHostWorktreeRefresh } from '../worktree/execution-hosts/host-worktree-refresh'
import {
  applyDesktopViewSettings,
  INITIAL_MOBILE_VIEW
} from '../worktree/workspace-list/workspace-view-settings'
import type { WorkspaceListItem } from '../worktree/workspace-list/workspace-list-types'
import {
  BOT_CHAT_TREE_READ_GAP_MS,
  hostBotTreeKey,
  startBotChatTreeReads,
  withHostBotChatArchives,
  type HostBotChatTrees
} from './bot-chat-tree-reads'
import { hostBotChatItems } from './host-bot-chat-items'

const NOW = 1_700_000_000_000
const KEY = hostBotTreeKey('local', 'bot')

const chat = (chatId: string, fields: Partial<BotChatTreeChat>): BotChatTreeChat => ({
  chatId,
  title: chatId,
  origin: 'side',
  live: 'idle',
  lastActiveAt: 5,
  unread: false,
  closed: false,
  tab: true,
  running: [],
  runningTotal: 0,
  finished: [],
  finishedTotal: 0,
  failedTotal: 0,
  ...fields
})
const ended = (worktreeId: string) => ({
  key: worktreeId,
  title: 'Read logs',
  state: 'done' as const,
  startedAt: 1,
  worktreeId
})
const TREE = {
  chats: [
    chat('home', { origin: 'home' }),
    chat('side', { finished: [ended('parent')], finishedTotal: 1 })
  ],
  workspaceChats: { parent: 'side' },
  workspacesWithoutWorkers: []
}
const ARCHIVE = {
  groups: [],
  archived: { side: { at: 9, activeAt: 5, by: 'manual' } },
  restored: {}
}

const ok = (result: unknown): RpcResponse => ({ id: '1', ok: true, result })
const refused = (code: string): RpcResponse => ({
  id: '1',
  ok: false,
  error: { code, message: code }
})

let trees: HostBotChatTrees
let archive: () => RpcResponse
let reads: ReturnType<typeof startBotChatTreeReads>

/** Reads the bot again once the gap allows it. */
async function read(): Promise<void> {
  await vi.advanceTimersByTimeAsync(BOT_CHAT_TREE_READ_GAP_MS)
  reads.readWhere(() => true)
  await vi.advanceTimersByTimeAsync(0)
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  trees = new Map()
  archive = () => ok(ARCHIVE)
  reads = startBotChatTreeReads((apply) => {
    trees = apply(trees)
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a read only sends requests
  const client = {
    sendRequest: async (method: string) => (method === 'bots.chatTree' ? ok(TREE) : archive())
  } as unknown as RpcClient
  reads.want(new Map([[KEY, { hostId: 'local', botId: 'bot', client }]]))
  await vi.advanceTimersByTimeAsync(0)
})
afterEach(() => {
  reads.stop()
  vi.useRealTimers()
})

const row = (worktreeId: string): WorkspaceListItem => ({
  row: {
    worktreeId,
    isActive: false,
    path: worktreeId,
    repoId: 'repo',
    repo: 'repo',
    branch: worktreeId,
    displayName: worktreeId,
    liveTerminalCount: 0,
    hasAttachedPty: false,
    unread: false,
    isPinned: false,
    linkedPR: null
  },
  view: {}
})

/** The list with an agent waiting for approval in the workspace under the side chat's ended one. */
function list(pins: readonly string[] = []): string[] {
  const tree = withHostBotChatArchives(trees, pins).get(KEY)
  const child = row('child')
  child.row.agents = [
    {
      paneKey: 'pane',
      parentPaneKey: null,
      agentType: 'claude',
      state: 'waiting',
      prompt: '',
      taskTitle: null,
      displayName: null,
      lastAssistantMessage: null,
      toolName: null,
      toolInput: null,
      interrupted: false,
      stateStartedAt: NOW,
      updatedAt: Date.now()
    }
  ]
  return (
    hostBotChatItems({
      tree: tree === 'loading' ? undefined : tree,
      branches: [{ id: 'parent', lines: [row('parent'), child] }],
      home: row('bot-home'),
      hostOf: () => 'local',
      hostKey: 'host',
      botId: 'bot',
      folds: Object.fromEntries(
        ['home', 'side'].map((id) => [botChatFoldKey('host', 'bot', id), 'open' as const])
      ),
      steps: {},
      dimmed: false
    }) ?? []
  ).map(({ view, row: drawn }) => view.botChat?.chat.chatId ?? drawn.worktreeId)
}

it('lists an agent under an archived chat with Home, as the desktop does', () => {
  expect(list()).toEqual(['home', 'child'])
})

it('keeps a pinned chat out of the archive', () => {
  const { pinnedBotChatIds } = hostViewSettingsSchema.parse({ ui: { pinnedBotChatIds: ['side'] } })
  const view = applyDesktopViewSettings(INITIAL_MOBILE_VIEW, { pinnedBotChatIds })
  expect(list(view.pinnedBotChatIds)).toEqual(['side', 'parent', 'child'])
})

it('keeps the last archive through a failed read, and has none from an older host', async () => {
  archive = () => refused('internal_error')
  await read()
  expect(list()).toEqual(['home', 'child'])
  archive = () => refused('method_not_found')
  await read()
  expect(list()).toEqual(['side', 'parent', 'child'])
})

it('moves an agent to Home on an open phone when the desktop unpins its chat, then archives it', async () => {
  archive = () => ok({ groups: [], archived: {}, restored: {} })
  await read()

  // The desktop: its saved UI, and the notices it sends its phones.
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the pins are read or changed
  let ui = { pinnedBotChatIds: ['side'] } as unknown as PersistedUIState
  let uiSaved: (next: PersistedUIState) => void = () => {}
  let notifyPhone: (event: unknown) => void = () => {}
  publishWorkspaceViewChanges(
    {
      getUI: () => ui,
      onUIChanged: (listener) => {
        uiSaved = listener
        return () => {}
      }
    },
    (event) => notifyPhone(event)
  )

  // The phone: in the foreground throughout, on one connection.
  let view = INITIAL_MOBILE_VIEW
  const stop = startHostWorktreeRefresh({
    client: {
      subscribe: (_method, _params, onEvent) => {
        notifyPhone = onEvent
        return () => {}
      },
      getState: () => 'connected',
      getLastConnectedAt: () => NOW,
      getGeneration: () => 1,
      onStateChange: () => () => {}
    },
    refreshWorktrees: () => {},
    syncViewSettings: async () => {
      const { pinnedBotChatIds } = hostViewSettingsSchema.parse({ ui })
      view = applyDesktopViewSettings(view, { pinnedBotChatIds })
    },
    appState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
    onBotsChanged: () => reads.readWhere(() => true)
  })
  notifyPhone({ type: 'ready' })
  await vi.advanceTimersByTimeAsync(BOT_CHAT_TREE_READ_GAP_MS)
  expect(list(view.pinnedBotChatIds)).toEqual(['side', 'parent', 'child'])

  ui = { ...ui, pinnedBotChatIds: [] }
  uiSaved(ui)
  await vi.advanceTimersByTimeAsync(BOT_CHAT_TREE_READ_GAP_MS)
  expect(list(view.pinnedBotChatIds)).toEqual(['side', 'parent', 'child'])

  archive = () => ok(ARCHIVE)
  notifyPhone({ type: 'botsChanged', botIds: ['bot'], kinds: ['groups'] })
  await vi.advanceTimersByTimeAsync(BOT_CHAT_TREE_READ_GAP_MS)
  expect(list(view.pinnedBotChatIds)).toEqual(['home', 'child'])
  stop()
})
