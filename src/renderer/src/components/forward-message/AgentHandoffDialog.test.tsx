// @vitest-environment happy-dom
import { afterEach, beforeEach, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import { AgentHandoffDialog } from './AgentHandoffDialog'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
const styles = readFileSync(join(import.meta.dirname, 'message-batch.css'), 'utf8')

const { send, owner, track, open, item } = vi.hoisted(() => ({
  send: vi.fn(),
  owner: vi.fn(),
  track: vi.fn(),
  open: vi.fn(),
  item: vi.fn()
}))
vi.mock('./agent-handoff', () => ({ handoffToAgent: send }))
vi.mock('../bots/items/bot-item-open', () => ({ openBotItem: item }))
vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => [
    { id: 'scout', hostId: 'local', name: 'Scout', agent: 'claude' },
    { id: 'viewer', hostId: 'local', name: 'Shared', shareViewer: true }
  ]
}))
vi.mock('@/lib/bot-hosts', () => ({ botRefKey: (b: { id: string }) => b.id }))
vi.mock('@/components/bots/BotAvatar', () => ({ BotAvatar: () => null }))
vi.mock('@/components/bots/use-bot-purposes', () => ({ useBotPurposes: () => new Map() }))
vi.mock('@/components/bots/workspace-agent-target', () => ({}))
vi.mock('@/app-shell/platform/web-client-location', () => ({ isLocalDesktopHost: owner }))
vi.mock('../bots/use-bot-chat-tree', () => ({
  useBotOwnChatTree: () => ({
    state: 'ready',
    chats: [
      { title: 'Old', chatId: 'one', origin: 'side', lastActiveAt: 1 },
      {
        title: 'Release',
        chatId: 'two',
        liveSessionId: 'current',
        origin: 'side',
        lastActiveAt: 2
      },
      { title: 'Closed', chatId: 'three', origin: 'side', closed: true }
    ]
  })
}))
const batch = {
  source: 'Planning',
  messages: [{ id: 'a', authorName: 'Ana', body: 'Prepare a plan' }]
}
const complete = vi.fn()
function show() {
  render(<AgentHandoffDialog batch={batch} close={vi.fn()} complete={complete} />)
}
afterEach(cleanup)
beforeEach(() => {
  vi.clearAllMocks()
  owner.mockReturnValue(true)
  open.mockResolvedValue(true)
  send.mockResolvedValue({ track, open })
})
it('filters by the selected agent, uses indicators only and retries the item without sending twice', async () => {
  show()
  expect(screen.queryByText('Shared')).toBeNull()
  fireEvent.click(screen.getByText('Existing chat'))
  expect(screen.queryByText('Closed')).toBeNull()
  expect(screen.getByRole('button', { name: 'Open draft' }).hasAttribute('disabled')).toBe(true)
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'RELE' } })
  expect(screen.queryByText('Old')).toBeNull()
  const row = screen.getByRole('button', { name: /Release/ })
  fireEvent.click(row)
  expect(row.getAttribute('aria-pressed')).toBe('true')
  expect(row.className).toBe('batch-result')
  expect(row.querySelector('.batch-indicator span')).not.toBeNull()
  expect(styles).toMatch(/\.message-sheet \.batch-result\s*\{[^}]*background:\s*transparent/)
  expect(styles).toMatch(/\.message-sheet\.knotport-modal-glass\s*\{[^}]*border:\s*0/)
  expect(screen.getByRole('checkbox').hasAttribute('disabled')).toBe(true)
  fireEvent.change(screen.getByPlaceholderText(/Summarize/), {
    target: { value: 'Plan the launch' }
  })
  fireEvent.click(screen.getByRole('checkbox'))
  const title = screen.getByLabelText('Task title')
  expect(screen.getAllByDisplayValue('Plan the launch')).toContain(title)
  fireEvent.change(title, { target: { value: 'Launch' } })
  track.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce('item-id')
  fireEvent.click(screen.getByRole('button', { name: 'Hand off to Scout' }))
  fireEvent.click(await screen.findByText('Retry task creation'))
  await waitFor(() =>
    expect(item).toHaveBeenCalledWith(expect.objectContaining({ id: 'scout' }), 'item-id')
  )
  expect(send).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ id: 'scout' }),
    { chatId: 'two', sessionId: 'current' },
    batch,
    'Plan the launch',
    'Launch'
  )
  expect(complete).toHaveBeenCalledTimes(1)
  expect(track).toHaveBeenCalledTimes(2)
})
it('hides tracking outside the owner desktop', () => {
  owner.mockReturnValue(false)
  show()
  expect(screen.queryByRole('checkbox')).toBeNull()
})
