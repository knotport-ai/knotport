// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  ClientMessageIdSchema,
  ConversationIdSchema,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { ContactChatMessageRow } from './ContactChatMessageRow'

afterEach(cleanup)

const SENT_AT = new Date(2026, 11, 8, 14, 7).toISOString()
const TIME = /^(14:07|0?2:07\sPM)$/

const message = (overrides: Partial<MessageView> = {}): MessageView => ({
  clientId: ClientMessageIdSchema.parse('0193a600-0000-7000-8000-000000000001'),
  serverId: null,
  serverSeq: 1,
  conversationId: ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499'),
  senderId: AccountIdSchema.parse('acct_11111111111111111111111111111111'),
  senderKind: 'person',
  senderBotId: null,
  kind: 'text',
  body: '离开他的',
  metadata: {},
  createdAt: SENT_AT,
  state: 'read',
  failureReason: null,
  ...overrides
})

function renderRow(
  view: MessageView,
  { isOwn = true, isGroup = false, showHeader = true } = {}
): { row: HTMLElement; meta: HTMLElement; bar: HTMLElement | null } {
  const { container } = render(
    <TooltipProvider>
      <ContactChatMessageRow
        message={view}
        isOwn={isOwn}
        isGroup={isGroup}
        showHeader={showHeader}
        person={{ name: 'Lin', face: { kind: 'generated', seed: 'lin' } }}
        onRetry={() => {}}
        onDiscard={() => {}}
        onReply={() => {}}
      />
    </TooltipProvider>
  )
  const metas = container.querySelectorAll<HTMLElement>('[data-message-meta]')
  expect(metas).toHaveLength(1)
  return {
    row: container,
    meta: metas[0]!,
    bar: container.querySelector<HTMLElement>('[data-message-hover-actions]')
  }
}

/** Every class between the meta and its row, any of which could hide it until hover. */
function classesUpToRow(element: HTMLElement): string {
  const classes: string[] = []
  for (
    let node: HTMLElement | null = element;
    node && !node.hasAttribute('data-contact-message');
    node = node.parentElement
  ) {
    classes.push(node.getAttribute('class') ?? '')
  }
  return classes.join(' ')
}

describe('message time and receipt', () => {
  it.each([
    ['queued', 'Queued', false],
    ['sending', 'Sending…', false],
    ['sent', 'Sent', false],
    ['delivered', 'Delivered', false],
    ['read', 'Read', true]
  ] as const)(
    'shows the time and the %s receipt without hover, in people and group chats',
    (state, label, accented) => {
      for (const isGroup of [false, true]) {
        const { meta } = renderRow(message({ state }), { isGroup })
        expect(meta.querySelector('time')?.textContent).toMatch(TIME)
        const receipt = screen.getByRole('img', { name: label })
        expect(meta.contains(receipt)).toBe(true)
        expect(receipt.tagName.toLowerCase()).toBe('svg')
        expect(receipt.getAttribute('data-receipt-state')).toBe(state)
        expect(receipt.classList.contains('text-chat-read-receipt')).toBe(accented)
        expect(classesUpToRow(meta)).not.toMatch(/opacity-0|group-hover|hidden|invisible/)
        cleanup()
      }
    }
  )

  it('draws one check for sent and two for delivered and read', () => {
    const icon = (state: MessageView['state']): string => {
      const { meta } = renderRow(message({ state }))
      const classes = meta.querySelector('[data-receipt-state]')?.getAttribute('class') ?? ''
      cleanup()
      return classes
    }
    expect(icon('sent')).not.toContain('lucide-check-check')
    expect(icon('delivered')).toContain('lucide-check-check')
    expect(icon('read')).toContain('lucide-check-check')
  })

  it('shows the time and edited mark but no receipt on messages from others', () => {
    for (const senderKind of ['person', 'bot'] as const) {
      const { meta } = renderRow(message({ senderKind, editedAt: SENT_AT }), {
        isOwn: false,
        isGroup: true
      })
      expect(meta.textContent).toMatch(/^\(edited\)/)
      expect(meta.querySelectorAll('time')[1]?.textContent).toMatch(TIME)
      expect(meta.querySelector('[data-receipt-state]')).toBeNull()
      cleanup()
    }
  })

  it('leaves a failed message its time, with the failure said below instead of a receipt', () => {
    const { meta, bar } = renderRow(message({ state: 'failed', failureReason: 'blocked' }))
    expect(meta.querySelector('time')).not.toBeNull()
    expect(meta.querySelector('[data-receipt-state]')).toBeNull()
    expect(bar).toBeNull()
  })

  it('keeps the time and receipt on a message that is only an image', () => {
    const { row, meta } = renderRow(
      message({
        body: '',
        metadata: {
          attachments: [
            {
              id: 'image-1',
              kind: 'image',
              name: 'shot.png',
              mimeType: 'image/png',
              dataUrl: 'data:image/png;base64,AAEC'
            }
          ]
        }
      })
    )
    expect(row.querySelector('[data-message-text]')).toBeNull()
    expect(meta.querySelector('[data-receipt-state="read"]')).not.toBeNull()
  })

  it('keeps the hover actions out of the bubble and free of the time and receipt', () => {
    const placements = [
      { isOwn: true, showHeader: true, at: 'bottom-full' },
      { isOwn: true, showHeader: false, at: '-top-2.5' },
      { isOwn: false, showHeader: true, at: '-top-0.5' },
      { isOwn: false, showHeader: false, at: '-top-2.5' }
    ]
    for (const { at, ...options } of placements) {
      const { row, meta, bar } = renderRow(message(), options)
      expect(bar?.classList.contains('absolute')).toBe(true)
      expect(bar?.classList.contains(at)).toBe(true)
      expect(bar?.querySelector('time, [data-receipt-state]')).toBeNull()
      expect(bar?.contains(meta)).toBe(false)
      expect(row.querySelector('[data-message-text]')?.parentElement?.contains(bar)).toBe(false)
      cleanup()
    }
  })

  it('keeps the time inside a stacked bubble whose corners tighten', () => {
    const own = renderRow(message(), { showHeader: false })
    const ownBubble = own.row.querySelector<HTMLElement>('[data-chat-bubble="own"]')
    expect(ownBubble?.contains(own.meta)).toBe(true)
    expect(ownBubble?.classList.contains('rounded-tr-[6px]')).toBe(true)
    cleanup()
    for (const senderKind of ['person', 'bot'] as const) {
      const { meta } = renderRow(message({ senderKind }), { isOwn: false, showHeader: false })
      expect(meta.closest('[class*="rounded-tl-[6px]"]')).not.toBeNull()
      cleanup()
    }
  })
})
