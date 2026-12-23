// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi, type Mock } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type * as BotCatalog from '@/lib/bot-catalog'
import type * as BotHosts from '@/lib/bot-hosts'
import { emitBotsChangedWindowEvent } from '@/lib/bots-changed-window-event'
import type { Bot } from '../../../../shared/bot-types'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { makeTestBotItem } from '../../../../shared/bots/bot-item.test-fixture'
import { groupBotItems } from '../../../../shared/bots/bot-item-groups'
import type { ChatTaskHandoff } from '../../../../shared/bots/bot-chat-task-handoff'
import type { ChatTask } from '../../../../shared/bots/bot-chat-tasks'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { BotChatTaskRows } from './BotChatTaskRows'
import { BOT, HEADLESS_WORKER } from './bot-task-destinations.test-fixture'
import { BotItemsList } from './items/BotItemsList'
import { mixedGeometry } from './items/bot-item-rows-geometry'

type Mocks = {
  bots: Bot[]
  openHome: Mock
  openItem: Mock
  openWorker: Mock
  rpc: Mock
}
const mocks = vi.hoisted((): Mocks => ({
  bots: [],
  openHome: vi.fn(async () => true),
  openItem: vi.fn(),
  openWorker: vi.fn(),
  rpc: vi.fn()
}))
vi.mock('@/lib/bot-catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof BotCatalog>()),
  useBots: () => mocks.bots,
  openBotHomeTab: mocks.openHome
}))
vi.mock('@/lib/bot-hosts', async (importOriginal) => ({
  ...(await importOriginal<typeof BotHosts>()),
  callBotRpc: mocks.rpc
}))
vi.mock('./items/bot-item-open', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  openBotItem: mocks.openItem
}))
vi.mock('./BotChatTreeWorkerRow', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  botChatTreeWorkerOpen: () => mocks.openWorker
}))

const PEER: Bot = makeTestBot({ id: 'peer', name: 'Developer', hostId: 'local' })
const HANDOFF: ChatTaskHandoff = {
  bot: { kind: 'bot', botId: 'peer', name: 'Developer' },
  task: {
    uid: 'peer-item',
    number: 108,
    title: 'Repair CSV import',
    state: { kind: 'working', with: [] },
    workerKeys: [HEADLESS_WORKER.key]
  },
  workers: [HEADLESS_WORKER]
}
const TASK: ChatTask = {
  uid: 'own-item',
  number: 107,
  title: 'Ship the import',
  state: { kind: 'waiting', on: 'Developer' },
  workerKeys: [],
  handoffs: [HANDOFF]
}
const CHAT: BotChatTreeChat = {
  chatId: 'builder-home',
  title: 'Home Chat',
  origin: 'home',
  live: 'idle',
  lastActiveAt: 1,
  unread: false,
  closed: false,
  running: [],
  runningTotal: 0,
  finished: [],
  finishedTotal: 0,
  failedTotal: 0,
  tasks: [TASK]
}

async function expectChain(container: HTMLElement): Promise<void> {
  const peer = await waitFor(() => {
    const found = container.querySelector<HTMLElement>('[data-bot-task-handoff="peer-item"]')
    expect(found).not.toBeNull()
    return found!
  })
  expect(peer.textContent).toContain('#108')
  expect(peer.getAttribute('aria-label')).toContain('Developer')
  const run = container.querySelector<HTMLElement>('[data-bot-sidebar-worker="worker-headless"]')!
  expect(run.querySelector('[data-live-generating="true"]')).not.toBeNull()
  const own = within(container).getByText('Ship the import')
  expect(own.compareDocumentPosition(peer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(peer.compareDocumentPosition(run) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

  fireEvent.click(peer)
  await waitFor(() => expect(mocks.openItem).toHaveBeenCalledExactlyOnceWith(PEER, 'peer-item'))
  expect(mocks.openHome).toHaveBeenCalledExactlyOnceWith(PEER)
  fireEvent.click(run)
  expect(mocks.openWorker).toHaveBeenCalledOnce()
}

beforeEach(() => {
  mocks.bots = [BOT, PEER]
  mocks.rpc.mockImplementation(async (_bot, method) =>
    method === 'bots.chatTree' ? { chats: [CHAT], workspaceChats: {} } : {}
  )
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const sidebar = { lineageChildrenByParentIdentity: new Map(), notes: new Map(), onOpen: () => {} }

it('lists the other bot’s item and its worker under the sidebar task, and folds them', async () => {
  const { container } = render(
    <TooltipProvider>
      <BotChatTaskRows sidebar={sidebar} bot={BOT} chat={CHAT} onOpenChat={() => {}} />
    </TooltipProvider>
  )
  await expectChain(container)
  const fold = screen.getByRole('button', { name: 'Fold Ship the import' })
  fireEvent.click(fold)
  expect(fold.getAttribute('aria-expanded')).toBe('false')
})

it('opens nothing for a bot the catalog does not list', () => {
  mocks.bots = [BOT]
  const { container } = render(
    <TooltipProvider>
      <BotChatTaskRows sidebar={sidebar} bot={BOT} chat={CHAT} onOpenChat={() => {}} />
    </TooltipProvider>
  )
  const peer = container.querySelector<HTMLButtonElement>('[data-bot-task-handoff="peer-item"]')
  expect(peer?.disabled).toBe(true)
  expect(container.querySelector('[data-bot-sidebar-worker]')).toBeNull()
})

it('lists them under the item in the Home panel, and follows the other bot’s changes', async () => {
  const item = makeTestBotItem(107, {
    uid: 'own-item',
    title: 'Ship the import',
    status: 'waiting',
    owner: { botId: BOT.id, name: BOT.name }
  })
  const { container } = render(
    <TooltipProvider>
      <BotItemsList
        bot={BOT}
        groups={groupBotItems([item], null, 1, '')}
        seenEventId=""
        closedTotal={0}
        onMoreClosed={null}
        staleDays={null}
        now={1}
        onOpen={() => {}}
      />
    </TooltipProvider>
  )
  await expectChain(container)
  const reads = (): number =>
    mocks.rpc.mock.calls.filter(([, method]) => method === 'bots.chatTree').length
  const before = reads()
  act(() => emitBotsChangedWindowEvent('local', { botIds: ['peer'], kinds: ['workers'] }))
  await waitFor(() => expect(reads()).toBeGreaterThan(before), { timeout: 3000 })
})

it('makes room in a windowed list for the lines under a row', () => {
  const geometry = mixedGeometry([false, false, true], { row: 30, placed: 46 }, [0, 2, 0])
  expect(geometry.height(1)).toBe(78)
  expect(geometry.offset(2)).toBe(108)
  expect(geometry.total).toBe(154)
  expect(geometry.indexAt(100)).toBe(1)
})
