// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import * as links from '@/lib/bot-link-open'
import * as catalog from '@/lib/bot-catalog'
import * as groups from '@/lib/bot-group-list'
import * as items from '@/components/bots/items/bot-item-open'
import {
  BotItemLinkHomeContext,
  resetBotItemLinkResolutionCache
} from '@/components/bots/items/bot-item-link-resolution'
import type { BotRef } from '@/lib/bot-hosts'
import { emitBotsChangedWindowEvent } from '@/lib/bots-changed-window-event'
import { NativeChatHeldTextSessionContext } from './native-chat-reply-reveals'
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
    expect(link.getAttribute('aria-description')).toBe('In progress')
    expect(
      link.firstElementChild?.matches('svg[data-bot-item-status="working"][fill="none"]')
    ).toBe(true)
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

const verified = { links: { '7': { number: 7, ownerBotId: 'other', ownerBotName: 'Other' } } }

function transcript(bot: BotRef = makeTestBot(), session = 'chat', number = 7) {
  return (
    <BotItemLinkHomeContext value={{ bot, group: false }}>
      <NativeChatHeldTextSessionContext value={session}>
        <NativeChatTranscriptColumn>
          <NativeChatMarkdown
            content={`See [Header](item:${number}) for details.`}
            variant="document"
          />
        </NativeChatTranscriptColumn>
      </NativeChatHeldTextSessionContext>
    </BotItemLinkHomeContext>
  )
}

function refresh(): void {
  emitBotsChangedWindowEvent('local', { kinds: ['items'] })
}

it('keeps only the chip geometry while rechecking a focused transcript link', async () => {
  const read = Promise.withResolvers<typeof verified>()
  vi.spyOn(rpc, 'callRuntimeRpc').mockResolvedValueOnce(verified).mockReturnValueOnce(read.promise)
  const open = vi.spyOn(items, 'openBotItemNumber').mockResolvedValue('opened')
  const { container, findByRole, getByText } = render(transcript())
  expect(container.querySelector('.truncate')).toBeNull()
  const link = await findByRole('link')
  expect(link.title).toBe('Other #7')
  link.focus()
  expect(document.activeElement).toBe(link)
  act(() => {
    refresh()
    // An event on the old DOM in the same turn must also fail closed.
    fireEvent.click(link)
  })
  const label = getByText('Header')
  const chip = label.parentElement!
  expect(label.classList.contains('truncate')).toBe(true)
  expect(chip.tagName).toBe('SPAN')
  expect(chip.className).toBe(link.className.replace('cursor-pointer', 'pointer-events-none'))
  expect(chip.getAttributeNames()).toEqual(['class'])
  expect(document.activeElement).not.toBe(link)
  expect(container.querySelector('a, [role="link"], [title], [tabindex]')).toBeNull()
  fireEvent.click(label)
  fireEvent.keyDown(label, { key: 'Enter' })
  expect(open).not.toHaveBeenCalled()

  read.resolve(verified)
  const restored = await findByRole('link')
  expect(document.activeElement).not.toBe(restored)
  fireEvent.keyDown(restored, { key: 'Enter' })
  expect(open).toHaveBeenCalledTimes(1)
})

it('keeps the verified glyph mounted without a clickable task while refreshing', async () => {
  const task = { ...verified.links['7'], status: 'done' }
  const read = Promise.withResolvers<typeof verified>()
  vi.spyOn(rpc, 'callRuntimeRpc')
    .mockResolvedValueOnce({ links: { '7': task } })
    .mockReturnValueOnce(read.promise)
  const open = vi.spyOn(items, 'openBotItemNumber').mockResolvedValue('opened')
  const page = render(transcript())
  const link = await page.findByRole('link')
  const glyph = link.querySelector('[data-bot-item-status="done"]')
  expect(glyph).not.toBeNull()
  link.focus()
  act(refresh)
  expect(page.queryByRole('link')).toBeNull()
  expect(link.getAttributeNames()).toEqual(['class'])
  expect(document.activeElement).not.toBe(link)
  expect(link.firstElementChild).toBe(glyph)
  fireEvent.click(link)
  fireEvent.keyDown(link, { key: 'Enter' })
  expect(open).not.toHaveBeenCalled()
  read.resolve({ links: { '7': task } })
  expect((await page.findByRole('link')).firstElementChild).toBe(glyph)
})

it.each(['missing', 'error'])(
  'drops the chip on %s and ignores an older successful read',
  async (outcome) => {
    const old = Promise.withResolvers<typeof verified>()
    const rpcCall = vi
      .spyOn(rpc, 'callRuntimeRpc')
      .mockResolvedValueOnce(verified)
      .mockReturnValueOnce(old.promise)
    if (outcome === 'missing') {
      rpcCall.mockResolvedValueOnce({ links: { '7': null } })
    } else {
      rpcCall.mockRejectedValueOnce(new Error('Unavailable'))
    }
    const { container, findByRole } = render(transcript())
    await findByRole('link')
    await act(async () => refresh())
    expect(container.querySelector('.truncate')).not.toBeNull()
    await act(async () => refresh())
    expect(container.querySelector('.truncate')).toBeNull()
    await act(async () => old.resolve(verified))
    expect(container.querySelector('a, .truncate')).toBeNull()
    expect(container.textContent).toBe('See Header for details.')
  }
)

it('does not reuse a chip for a different task, bot, host, session or account', async () => {
  vi.spyOn(rpc, 'callRuntimeRpc')
    .mockResolvedValueOnce(verified)
    .mockReturnValue(new Promise(() => {}))
  const { container, findByRole, rerender } = render(transcript())
  await findByRole('link')
  for (const other of [
    transcript(makeTestBot({ id: 'another' })),
    transcript({ ...makeTestBot(), hostId: 'runtime:remote' }),
    transcript({
      ...makeTestBot(),
      itemsPeopleScope: { accountId: 'other', conversationId: 'chat' }
    }),
    transcript(makeTestBot(), 'another'),
    transcript(makeTestBot(), 'chat', 8)
  ]) {
    rerender(other)
    expect(container.querySelector('a, .truncate')).toBeNull()
    rerender(transcript())
    await findByRole('link')
  }
  act(() => {
    useAppStore.setState({
      knotportProfileAuthStatus: {
        activeProfileId: 'other',
        configured: true,
        state: 'local',
        persistence: 'none'
      }
    })
  })
  expect(container.querySelector('a, .truncate')).toBeNull()
})

it.each(['verified', 'pending'])(
  'forgets a %s read while no links observe deletions',
  async (state) => {
    const old = Promise.withResolvers<typeof verified>()
    const deleted = Promise.withResolvers<{ links: { '7': null } }>()
    const reads = vi
      .spyOn(rpc, 'callRuntimeRpc')
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(deleted.promise)
    const page = render(transcript())
    await waitFor(() => expect(reads).toHaveBeenCalledTimes(1))
    if (state === 'verified') {
      old.resolve(verified)
      await page.findByRole('link')
      page.rerender(transcript())
      expect(page.getByRole('link').title).toBe('Other #7')
    }
    page.unmount()
    await Promise.resolve()
    refresh()
    const reopened = render(transcript())
    expect(reopened.container.querySelector('a, .truncate')).toBeNull()
    await act(async () => old.resolve(verified))
    expect(reads).toHaveBeenCalledTimes(2)
    expect(reopened.container.querySelector('a, .truncate')).toBeNull()
    await act(async () => deleted.resolve({ links: { '7': null } }))
    expect(reopened.container.querySelector('a, .truncate')).toBeNull()
  }
)

it('ignores a missing click result when the link has since been verified again', async () => {
  const click = Promise.withResolvers<'missing'>()
  const open = vi
    .spyOn(items, 'openBotItemNumber')
    .mockReturnValueOnce(click.promise)
    .mockResolvedValue('missing')
  const say = vi.spyOn(links, 'sayBotItemNotOpened').mockImplementation(() => {})
  vi.spyOn(rpc, 'callRuntimeRpc').mockResolvedValue(verified)
  const page = render(transcript())
  fireEvent.click(await page.findByRole('link'))
  expect(open).toHaveBeenCalledTimes(1)
  await act(async () => refresh())
  const fresh = page.getByRole('link')
  await act(async () => click.resolve('missing'))
  expect(say).not.toHaveBeenCalled()
  expect(page.getByRole('link')).toBe(fresh)
  fireEvent.click(fresh)
  await waitFor(() => expect(say).toHaveBeenCalledWith('missing', 'local'))
  expect(page.queryByRole('link')).toBeNull()
})
