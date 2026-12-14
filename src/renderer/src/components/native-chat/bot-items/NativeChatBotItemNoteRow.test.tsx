// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import {
  useBotLinkItemTarget,
  targetBotSidebarTask
} from '@/lib/agent-session/open/bot-link-item-target'
import { NativeChatVisualOwnerContext } from '../media/visuals/native-chat-visual-owner'
import { NativeChatTranscriptColumn } from '../NativeChatTranscriptColumn'
import { TooltipProvider } from '@/components/ui/tooltip'
import { NativeChatMentionNamesContext } from '../native-chat-markdown-mentions'
import { NativeChatBotItemNoteRow } from './NativeChatBotItemNoteRow'

afterEach(() => {
  cleanup()
  useBotLinkItemTarget.setState(useBotLinkItemTarget.getInitialState())
})

const ROOM = ['Maya']
const OWNER = { sessionId: 'home', worktreeId: 'demo', target: { kind: 'local' } } as const

it("draws the owner's item comment as chat draws their message: mention chips and Markdown", () => {
  const { container } = render(
    <TooltipProvider>
      <NativeChatMentionNamesContext.Provider value={ROOM}>
        <NativeChatBotItemNoteRow
          note={{
            noteId: 'n1',
            by: 'owner',
            entries: [
              {
                uid: 'item-1',
                number: 1,
                title: 'Share links',
                status: 'working',
                event: 'commented',
                text: 'ask [Bot: Layout owner](bot:b-1) and @Maya about **the default**'
              }
            ]
          }}
        />
      </NativeChatMentionNamesContext.Provider>
    </TooltipProvider>
  )
  const chips = [...container.querySelectorAll('[data-knotport-mention]')].map(
    (chip) => chip.textContent
  )
  expect(chips).toEqual(['@Layout owner', '@Maya'])
  expect(container.querySelector('strong')?.textContent).toBe('the default')
  expect(container.textContent).not.toContain('](bot:')
  expect(container.textContent).not.toContain('**')
})

it('keeps a revealed task on one line and reserves its ring for keyboard focus', () => {
  const title = 'Review the invitation flow across every supported workspace permission'
  targetBotSidebarTask('home', 'item-1')
  const row = (
    <TooltipProvider>
      <NativeChatVisualOwnerContext.Provider value={OWNER}>
        <NativeChatBotItemNoteRow
          note={{
            noteId: 'update',
            by: 'bot',
            entries: [{ uid: 'item-1', number: 1, title, status: 'working', event: 'made' }]
          }}
        />
      </NativeChatVisualOwnerContext.Provider>
    </TooltipProvider>
  )
  const { getByRole, getByText, rerender } = render(row)
  const outside = getByRole('button', { name: new RegExp(title) })
  expect(outside.classList.contains('ring-1')).toBe(true)
  expect(outside.classList.contains('leading-5')).toBe(true)
  rerender(<NativeChatTranscriptColumn>{row}</NativeChatTranscriptColumn>)
  const link = getByRole('button', { name: new RegExp(title) })
  expect(link.hasAttribute('data-revealed-bot-item')).toBe(true)
  expect(link.querySelector('svg.shrink-0')).not.toBeNull()
  expect(getByText(title).classList.contains('truncate')).toBe(true)
  expect(link.className).toContain('focus-visible:ring-2')
  expect(link.className).not.toMatch(/(^| )ring-/)
  expect(link.className).toContain('leading-[inherit]')
  expect(link.className).toContain('bg-black/5')
  expect(link.className).toContain('dark:bg-white/[0.075]')
  expect(link.className).toContain('hover:bg-black/[0.09]')
  expect(link.className).toContain('dark:hover:bg-white/[0.13]')
})
