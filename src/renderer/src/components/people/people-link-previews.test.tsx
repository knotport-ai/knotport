// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'
import { UnifiedGroupTranscript } from '../bots/UnifiedGroupTranscript'
import { ContactChatTranscriptScroll } from './ContactChatTranscriptScroll'
import { BENCH_ME_ID, buildBenchDataset } from './conversation-transcript-memory-bench-data'
import { renderPrivateHighlightedBody } from './private-mode/PrivateModeTimelineParts'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  useAppStore.setState({ settings: useAppStore.getInitialState().settings })
})

function renderTranscript(group: boolean, bodies: string[]) {
  const data = buildBenchDataset(bodies.length, 1)[0]!
  const messages = (group ? data.groupMessages : data.directMessages).map((message, i) => ({
    ...message,
    body: bodies[i]!
  }))
  const common = {
    messages,
    accountId: BENCH_ME_ID,
    activeRuns: [],
    hasMore: false,
    loadingEarlier: false,
    onLoadEarlier: vi.fn(),
    onRetry: vi.fn(),
    onDiscard: vi.fn(),
    onReply: vi.fn()
  }
  render(
    <TooltipProvider>
      {group ? (
        <UnifiedGroupTranscript
          {...common}
          group={data.groupConversation}
          localBots={[]}
          delegations={[]}
        />
      ) : (
        <ContactChatTranscriptScroll
          {...common}
          scrollRef={{ current: null }}
          stickToBottomRef={{ current: true }}
          conversation={data.directConversation}
          ownBots={[]}
          person={data.contact}
          mentionHints={[]}
          delegations={{
            delegations: [],
            byId: new Map(),
            byOriginMessageId: new Map(),
            busyId: null,
            actions: {},
            createDelegation: vi.fn(),
            refresh: vi.fn()
          }}
        />
      )}
    </TooltipProvider>
  )
}

function stubPreview() {
  vi.useFakeTimers()
  const get = vi.fn(async ({ url }: { url: string }) => ({
    kind: 'page',
    preview: {
      url,
      title: 'Release highlights',
      siteName: 'Example',
      description: 'Details from the release team.',
      imageDataUrl: null,
      faviconDataUrl: null
    }
  }))
  const openUrl = vi.fn()
  vi.stubGlobal('api', { ...window.api, linkPreview: { get }, shell: { openUrl } })
  return { get, openUrl }
}

async function hover(link: HTMLElement) {
  fireEvent.pointerOver(link, { pointerType: 'mouse', buttons: 0 })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(400)
  })
}

it.each(['direct', 'group'])(
  'previews incoming, outgoing and forwarded links on demand in %s chats',
  async (mode) => {
    const { get, openUrl } = stubPreview()
    const host = `${mode}.example.com`
    renderTranscript(mode === 'group', [
      `https://${host}/guide#intro`,
      `[notes](http://${host}/notes)`,
      `www.${host}/news\n\nForwarded from Ava:\nReady for review.`,
      'mailto:team@example.com [inert](javascript:alert(1))'
    ])
    const links = screen.getAllByRole('link')
    expect(links).toHaveLength(4)
    expect(get).not.toHaveBeenCalled()
    await hover(links[3]!)
    expect(get).not.toHaveBeenCalled()
    expect(document.querySelector('[data-slot="hover-card-content"]')).toBeNull()
    const destinations = [
      `https://${host}/guide`,
      `http://${host}/notes`,
      `https://www.${host}/news`
    ]
    for (const [index, url] of destinations.entries()) {
      const anchor = links[index]!
      await hover(anchor)
      expect(get).toHaveBeenNthCalledWith(index + 1, { url })
      const card = screen
        .getByText('Release highlights')
        .closest('[data-slot="hover-card-content"]')
      expect(card?.textContent).toContain('Details from the release team.')
      expect(card?.textContent).toContain('Example')
      fireEvent.click(anchor)
      expect(openUrl).toHaveBeenLastCalledWith(anchor.getAttribute('href'))
      expect(screen.queryByText('Release highlights')).toBeNull()
    }
  }
)

it('keeps private messages clickable without requesting previews', async () => {
  const { get, openUrl } = stubPreview()
  render(
    <div>{renderPrivateHighlightedBody('https://private.example.org/secret', undefined, [])}</div>
  )
  const link = screen.getByRole('link')
  await hover(link)
  expect(get).not.toHaveBeenCalled()
  fireEvent.click(link)
  expect(openUrl).toHaveBeenCalledWith('https://private.example.org/secret')
})

it('respects the chat link preview preference and excludes local hosts', async () => {
  const { get } = stubPreview()
  renderTranscript(false, ['http://localhost:8080', 'https://public.example.com'])
  await hover(screen.getByRole('link', { name: 'http://localhost:8080' }))
  act(() =>
    useAppStore.setState({
      settings: { ...getDefaultSettings('/fixture'), nativeChatLinkPreviews: false }
    })
  )
  await hover(screen.getByRole('link', { name: 'https://public.example.com' }))
  expect(get).not.toHaveBeenCalled()
})
