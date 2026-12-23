// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { AGENT_SESSION_TURN_NOTICE_PRESENTATION } from '../../../../../../shared/agent-session/journal/agent-session-turn-notice'
import { CODEX_BROWSER_COMPLETION_PRESENTATION } from '../../../../../../shared/agent-session/journal/codex-browser-completion'
import { NativeChatUserBubble } from '../rows/NativeChatUserBubble'
import { NativeChatNoticeRow } from './NativeChatNoticeRow'

afterEach(() => {
  cleanup()
})

it('renders a Codex browser completion as an activity row with its title', () => {
  render(
    <NativeChatNoticeRow
      block={{
        type: 'text',
        text: 'Checked the browser settings',
        presentation: CODEX_BROWSER_COMPLETION_PRESENTATION
      }}
    />
  )
  const title = screen.getByTitle('Checked the browser settings')
  expect(title.textContent).toBe('Checked the browser settings')
})

it('renders user chat bubbles with clean borderless soft-filled styling matching People/Group chat', () => {
  const { container } = render(<NativeChatUserBubble>hi</NativeChatUserBubble>)
  const bubble = container.firstElementChild as HTMLElement | null
  expect(bubble).not.toBeNull()
  expect(bubble?.textContent).toBe('hi')
  expect(bubble?.className).toContain('rounded-[18px]')
  expect(bubble?.className).toContain('border-0')
  expect(bubble?.className).toContain('bg-chat-user-surface')
  expect(bubble?.className).not.toContain('border-chat-user-border')
  expect(bubble?.className).not.toContain('border-border')
})

it('renders a standalone provider failover notice as a borderless centered muted status line', () => {
  const { container } = render(
    <NativeChatNoticeRow
      block={{
        type: 'text',
        text: 'Switched to Codex (Claude reached its usage limit)',
        tone: 'notice',
        presentation: AGENT_SESSION_TURN_NOTICE_PRESENTATION
      }}
    />
  )
  const status = screen.getByRole('status')
  expect(status.textContent).toBe('Switched to Codex (Claude reached its usage limit)')
  expect(status.className).toContain('text-center')
  expect(status.className).not.toContain('border-border')
  expect(status.className).not.toContain('rounded-md')
  expect(container.querySelector('.border-border')).toBeNull()
})
