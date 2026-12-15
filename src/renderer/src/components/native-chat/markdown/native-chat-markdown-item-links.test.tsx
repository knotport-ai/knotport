// @vitest-environment happy-dom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import * as catalog from '@/lib/bot-catalog'
import * as groups from '@/lib/bot-group-list'
import * as items from '@/components/bots/items/bot-item-open'
import {
  BotItemLinkHomeContext,
  resetBotItemLinkResolutionCache
} from '@/components/bots/items/bot-item-link-resolution'
import * as rpc from '@/runtime/rpc/calls/runtime-rpc-call'
import { makeTestBot } from '../../../../../shared/bots/bot.test-fixture'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { NativeChatTranscriptColumn } from '../NativeChatTranscriptColumn'
import { NativeChatMarkdown } from './NativeChatMarkdown'

const initial = useAppStore.getState()

beforeEach(() => {
  resetBotItemLinkResolutionCache()
})

afterEach(() => {
  cleanup()
  resetBotItemLinkResolutionCache()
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

it.each(['Enter', 'click'])(
  'opens a single-line task link in a bot chat with %s',
  async (action) => {
    const bot = makeTestBot()
    vi.spyOn(catalog, 'useBots').mockReturnValue([bot])
    vi.spyOn(groups, 'useBotGroups').mockReturnValue([])
    vi.spyOn(rpc, 'callRuntimeRpc').mockResolvedValue({
      links: {
        '7': {
          uid: 'uid-7',
          number: 7,
          title: 'Header copy',
          status: 'working',
          ownerBotId: bot.id,
          ownerBotName: bot.name
        }
      }
    })
    const open = vi.spyOn(items, 'openBotItemNumber').mockResolvedValue('opened')
    useAppStore.setState({ activeWorktreeId: folderWorkspaceKey(bot.folderWorkspaceId) })
    const markdown = (
      <NativeChatMarkdown content="See [Header copy](item:7) for details." variant="document" />
    )
    const { findByRole, getByRole, getByText, rerender } = render(markdown)
    const outside = await findByRole('link', { name: 'Header copy' })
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
  }
)

it('opens cross-bot same-owner task links and degrades unknown or inaccessible tasks to plain text', async () => {
  const coordinator = makeTestBot({ id: 'bot-coord', name: 'Coordinator' })
  const specialist = makeTestBot({ id: 'bot-spec', name: 'Specialist' })
  vi.spyOn(catalog, 'useBots').mockReturnValue([coordinator, specialist])
  vi.spyOn(groups, 'useBotGroups').mockReturnValue([])
  vi.spyOn(rpc, 'callRuntimeRpc').mockResolvedValue({
    links: {
      '18': {
        uid: 'uid-18',
        number: 18,
        title: 'Push cover branch',
        status: 'needs_you',
        ownerBotId: specialist.id,
        ownerBotName: specialist.name
      },
      '999': null
    }
  })
  const open = vi.spyOn(items, 'openBotItemNumber').mockResolvedValue('opened')
  useAppStore.setState({ activeWorktreeId: folderWorkspaceKey(coordinator.folderWorkspaceId) })

  const { findByRole, queryByRole, container } = render(
    <NativeChatMarkdown
      content="Approve in [Push cover branch](item:18); ignore [Unknown task](item:999)."
      variant="document"
    />
  )

  const crossBotLink = await findByRole('link', { name: 'Push cover branch' })
  expect(crossBotLink.getAttribute('data-cross-bot-task-link')).toBe(specialist.id)
  expect(crossBotLink.getAttribute('title')).toBe('Specialist #18')
  fireEvent.click(crossBotLink)
  expect(open).toHaveBeenCalledWith(
    { bot: coordinator, group: false },
    18,
    expect.any(Function),
    expect.anything()
  )

  // Unknown or inaccessible task degrades cleanly to plain text with no link element.
  expect(queryByRole('link', { name: 'Unknown task' })).toBeNull()
  expect(container.textContent).toContain('Unknown task')
})

it('resolves task links inside BotItemLinkHomeContext even outside a bot workspace', async () => {
  const coordinator = makeTestBot({ id: 'bot-coord', name: 'Coordinator' })
  const specialist = makeTestBot({ id: 'bot-spec', name: 'Specialist' })
  vi.spyOn(rpc, 'callRuntimeRpc').mockResolvedValue({
    links: {
      '18': {
        uid: 'uid-18',
        number: 18,
        title: 'Push cover branch',
        status: 'needs_you',
        ownerBotId: specialist.id,
        ownerBotName: specialist.name
      }
    }
  })
  const open = vi.spyOn(items, 'openBotItemNumber').mockResolvedValue('opened')

  const { findByRole } = render(
    <BotItemLinkHomeContext value={{ bot: coordinator, group: false }}>
      <NativeChatMarkdown content="See [Push cover branch](item:18)." variant="document" />
    </BotItemLinkHomeContext>
  )

  const link = await findByRole('link', { name: 'Push cover branch' })
  fireEvent.click(link)
  await waitFor(() => {
    expect(open).toHaveBeenCalledWith(
      { bot: coordinator, group: false },
      18,
      expect.any(Function),
      expect.anything()
    )
  })
})
