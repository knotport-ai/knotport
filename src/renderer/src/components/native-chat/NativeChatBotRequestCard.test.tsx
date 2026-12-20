// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import * as catalog from '@/lib/bot-catalog'
import * as hosts from '@/lib/bot-hosts'
import * as rpc from '@/runtime/rpc/calls/runtime-rpc-call'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { NativeChatLinkClickContext } from './links/actions/native-chat-link-click-context'
import { NativeChatVisualOwnerContext } from './media/visuals/native-chat-visual-owner'
import { NativeChatBotRequestCard } from './NativeChatBotRequestCard'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const owner = { sessionId: 'chat', worktreeId: 'workspace', target: { kind: 'local' } } as const
const url = 'https://example.com/research/choices'
const answer = [
  `See [source table](${url}) and **check** \`total\`.`,
  '',
  '- First sample',
  '- Second sample',
  '',
  '> Rounded percentages',
  '',
  '| Sample | Count |',
  '| --- | --- |',
  '| A | 12 |',
  '',
  '[unsafe](javascript:alert(1)) <script>alert(2)</script>'
].join('\n')

it.each([
  ['question', false],
  ['handoff', false],
  ['question', true],
  ['handoff', true]
] as const)('renders a safe, interactive %s answer (paired = %s)', async (purpose, paired) => {
  const bot = makeTestBot({ name: 'Reviewer' })
  const reading = { outcome: 'answered', answer, mailIds: [] }
  vi.spyOn(catalog, 'useBots').mockReturnValue([bot])
  vi.spyOn(hosts, 'callBotRpc').mockResolvedValue(reading)
  vi.spyOn(rpc, 'callRuntimeRpc').mockResolvedValue(reading)
  const open = vi.fn((event: React.MouseEvent<HTMLElement>, _href?: string) =>
    event.preventDefault()
  )
  const card = {
    purpose,
    messageId: 'message',
    subject: 'Compare samples',
    toBotId: bot.id,
    toBotName: bot.name,
    client: paired ? { installationId: 'studio', computer: 'Studio' } : undefined
  }
  const { container } = render(
    <TooltipProvider>
      <NativeChatVisualOwnerContext.Provider value={owner}>
        <NativeChatLinkClickContext.Provider value={open}>
          <NativeChatBotRequestCard card={card} cardId="request" timestamp={null} fallback="" />
        </NativeChatLinkClickContext.Provider>
      </NativeChatVisualOwnerContext.Provider>
    </TooltipProvider>
  )
  const heading = purpose === 'question' ? 'Asked' : 'Handed to'
  const toggle = await screen.findByRole('button', { name: new RegExp(heading), expanded: false })
  fireEvent.click(toggle)
  const link = await screen.findByRole('link', { name: 'source table' })
  expect(link.tagName).toBe('A')
  expect(link.getAttribute('href')).toBe(url)
  expect(link.closest('[data-markdown-variant="activity"]')).not.toBeNull()
  expect(container.textContent).not.toContain('[source table](')
  expect(container.querySelector('strong')?.textContent).toBe('check')
  expect(container.querySelector('code')?.textContent).toBe('total')
  expect(container.querySelectorAll('ul li')).toHaveLength(2)
  expect(container.querySelector('blockquote')?.textContent).toContain('Rounded percentages')
  expect(container.querySelector('table td')?.textContent).toBe('A')
  expect(container.querySelector('script, [href^="javascript:" i]')).toBeNull()
  expect(screen.queryByRole('link', { name: 'unsafe' })).toBeNull()
  fireEvent.click(link)
  expect(open).toHaveBeenCalledWith(expect.anything(), url)
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
})
