// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import * as catalog from '@/lib/bot-catalog'
import * as groups from '@/lib/bot-group-list'
import * as items from '@/components/bots/items/bot-item-open'
import { makeTestBot } from '../../../../../shared/bots/bot.test-fixture'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { NativeChatTranscriptColumn } from '../NativeChatTranscriptColumn'
import { NativeChatMarkdown } from './NativeChatMarkdown'

const initial = useAppStore.getState()
afterEach(() => {
  cleanup()
  useAppStore.setState(initial, true)
  vi.restoreAllMocks()
})

it('shows an item link outside any agent chat as its words, without reading the agent lists', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  const { container } = render(
    <NativeChatMarkdown content="The fix, [Header copy](item:7), waits." variant="document" />
  )
  expect(container.textContent).toBe('The fix, Header copy, waits.')
  expect(container.querySelector('a')).toBeNull()
  // A list read fails here (no host), and says so once its promise settles.
  for (let turn = 0; turn < 20; turn++) {
    await Promise.resolve()
  }
  expect(errors.mock.calls.map((call) => String(call[0]))).toEqual([])
})

it("keeps react-markdown's node off the spans it draws", () => {
  const { container } = render(<NativeChatMarkdown content="Area $x^2$ here" variant="document" />)
  expect(container.querySelector('[data-math-source]')).not.toBeNull()
  expect(container.querySelector('[node]')).toBeNull()
})

it.each(['Enter', 'click'])('opens a single-line task link in a bot chat with %s', (action) => {
  const bot = makeTestBot()
  vi.spyOn(catalog, 'useBots').mockReturnValue([bot])
  vi.spyOn(groups, 'useBotGroups').mockReturnValue([])
  const open = vi.spyOn(items, 'openBotItemNumber').mockResolvedValue('opened')
  useAppStore.setState({ activeWorktreeId: folderWorkspaceKey(bot.folderWorkspaceId) })
  const markdown = (
    <NativeChatMarkdown content="See [Header copy](item:7) for details." variant="document" />
  )
  const { getByRole, getByText, rerender } = render(markdown)
  const outside = getByRole('link', { name: 'Header copy' })
  expect(outside.className).toBe('cursor-pointer underline')
  expect(outside.childElementCount).toBe(0)
  rerender(<NativeChatTranscriptColumn>{markdown}</NativeChatTranscriptColumn>)
  const link = getByRole('link', { name: 'Header copy' })
  expect(link.tabIndex).toBe(0)
  expect(link.className).toContain('align-baseline')
  expect(getByText('Header copy').classList.contains('truncate')).toBe(true)
  if (action === 'Enter') {
    fireEvent.keyDown(link, { key: action })
  } else {
    fireEvent.click(link)
  }
  expect(open).toHaveBeenCalledWith(
    { bot, group: false },
    7,
    expect.any(Function),
    expect.anything()
  )
})
