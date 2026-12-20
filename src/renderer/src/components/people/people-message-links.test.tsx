// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { ContactChatMessageRow } from './ContactChatMessageRow'
import { renderPeopleLinks } from './people-message-links'
import { renderPrivateHighlightedBody } from './private-mode/PrivateModeTimelineParts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const wiki = 'https://en.wikipedia.org/wiki/Rust_(programming_language)'
const long = `https://example.com/${'a'.repeat(200)}`

it('preserves punctuation, balanced brackets, line breaks and surrounding prose', () => {
  const suffixes = Array.from('.,!?:;。，！？）】》、)]👍')
  const text = [
    `(${wiki}).`,
    'http://example.com/a[b]]',
    ...suffixes.map((mark) => `www.example.com/docs${mark}`)
  ].join('\n')
  const { container } = render(<div>{renderPeopleLinks(text)}</div>)
  expect(container.textContent).toBe(text)
  expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
    wiki,
    'http://example.com/a[b]',
    ...suffixes.map(() => 'https://www.example.com/docs')
  ])
})

it('keeps ordinary brackets and supports adjacent prose and Markdown destinations', () => {
  const text = `[todo] 看这个https://knotport.com/docs很清楚。按[原文](https://example.com)看 [Rust](${wiki})`
  const { container } = render(<div>{renderPeopleLinks(text)}</div>)
  expect(container.textContent).toBe('[todo] 看这个https://knotport.com/docs很清楚。按原文看 Rust')
  expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
    'https://knotport.com/docs',
    'https://example.com',
    wiki
  ])
})

it('leaves unsafe schemes, mail headers, email addresses and handles literal', () => {
  const text = [
    'javascript:alert(1) [bad](JAVASCRIPT:alert(1)) [https://example.com](data:text/plain,hi)',
    'data:text/html,test file:///tmp/example [file](file:///tmp/example) vbscript:msgbox(1) javascript:https://example.com data:text/plain,www.example.com',
    '[bad](//example.com) [bad](https://user@example.com) https:// www. https://[broken',
    'alice@www.example.com www.user@example.com @www.example.com @handle',
    'mailto:team@example.com?bcc=test@example.com mailto:team@example.com%0Aattach=bad'
  ].join('\n')
  expect(renderPeopleLinks(text)).toBe(text)
})

it('keeps Private Mode mentions next to links', () => {
  const { container } = render(
    <div>
      {renderPrivateHighlightedBody('@Ava www.example.com', undefined, [
        { kind: 'person', label: 'Ava' }
      ])}
    </div>
  )
  expect(container.querySelector('[data-message-mention]')?.textContent).toBe('@Ava')
  expect(screen.getByRole('link').getAttribute('href')).toBe('https://www.example.com')
})

it.each([
  { isGroup: false, isOwn: false },
  { isGroup: false, isOwn: true },
  { isGroup: true, isOwn: false },
  { isGroup: true, isOwn: true }
])(
  'opens human links without selecting or replying (group=$isGroup, own=$isOwn)',
  ({ isGroup, isOwn }) => {
    const openUrl = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('api', { ...window.api, shell: { openUrl } })
    const onBubble = vi.fn()
    const peer = AccountIdSchema.parse('acct_peer')
    const message: MessageView = {
      clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440001'),
      conversationId: ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334455'),
      serverId: null,
      serverSeq: null,
      senderKind: 'person',
      senderId: isOwn ? AccountIdSchema.parse('acct_self') : peer,
      body: `@Ava https://example.com 👍\n@Scout [guide](http://example.com/docs) www.example.com mailto:team@example.com ${long}`,
      mentions: [
        { kind: 'person', accountId: peer, label: 'Ava' },
        { kind: 'bot', botId: BotIdSchema.parse('bot_scout'), label: 'Scout' }
      ],
      createdAt: '2026-12-18T12:00:00Z',
      state: 'sent',
      failureReason: null
    }
    const { container } = render(
      <TooltipProvider>
        <div onClick={onBubble}>
          <ContactChatMessageRow
            message={message}
            isOwn={isOwn}
            isGroup={isGroup}
            showHeader
            person={{ name: 'Ava', face: { kind: 'generated', seed: 'ava' } }}
            onRetry={vi.fn()}
            onDiscard={vi.fn()}
            onReply={onBubble}
            selectionMode
            onToggleSelect={onBubble}
          />
        </div>
      </TooltipProvider>
    )
    expect(
      Array.from(container.querySelectorAll('[data-message-mention]'), (node) => node.textContent)
    ).toEqual(['@Ava', '@Scout'])
    expect(screen.getByRole('link', { name: long }).className).toContain('[overflow-wrap:anywhere]')
    const links = screen.getAllByRole('link')
    expect(links).toHaveLength(5)
    for (const link of links) {
      expect(fireEvent.click(link)).toBe(false)
    }
    expect(openUrl.mock.calls).toEqual([
      ['https://example.com'],
      ['http://example.com/docs'],
      ['https://www.example.com'],
      ['mailto:team@example.com'],
      [long]
    ])
    expect(onBubble).not.toHaveBeenCalled()
  }
)
