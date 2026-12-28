// @vitest-environment happy-dom
import { useRef } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ConversationMessageMenuActions } from '@/components/conversations/message-actions/use-conversation-message-interactions'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { selectWords } from '../../../../../../shared/native-chat/copy/rich-copy-dom.test-fixture'
import { RICH_CHAT_COPY } from '../../../../../../shared/native-chat/copy/rich-copy-switch'
import { MessageRow } from '../../messages/rows/NativeChatMessageRow'
import {
  emptyNativeChatContextMenuActions,
  useNativeChatContextMenu
} from './use-native-chat-context-menu'

const ui = {
  writeClipboardText: vi.fn(async (_text: string) => {}),
  writeClipboardRichText: vi.fn(async (_content: { text: string; html: string }) => {})
}
const previousApi = window.api

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(window, { api: { ...previousApi, ui: { ...previousApi?.ui, ...ui } } })
})

afterEach(() => {
  cleanup()
  document.getSelection()?.removeAllRanges()
  RICH_CHAT_COPY.enabled = true
  window.api = previousApi
})

const menuActions: ConversationMessageMenuActions = {
  isMessagePinned: () => false,
  onQuoteMessage: () => {},
  onTogglePinMessage: () => {},
  onSelectMessage: () => {},
  onDeleteMessage: () => {}
}

function Chat({
  role,
  text,
  people
}: {
  role: NativeChatMessage['role']
  text: string
  people: boolean
}): React.JSX.Element {
  const rootRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef(null)
  const messageListRef = useRef({ messageCopyText: () => text })
  const { onContextMenuCapture, menu } = useNativeChatContextMenu({
    rootRef,
    composerRef,
    showTerminalPaneActions: false,
    conversationMessageActions: people ? menuActions : undefined,
    messageListRef,
    actions: { ...emptyNativeChatContextMenuActions, onPaste: () => {} }
  })
  return (
    <TooltipProvider>
      <div ref={rootRef} onContextMenuCapture={onContextMenuCapture}>
        <div data-native-chat-scroll>
          <MessageRow
            message={{
              id: 'm',
              role,
              source: 'transcript',
              timestamp: 1,
              blocks: [{ type: 'text', text }]
            }}
            expandSignal={false}
            onScrollMessageToTop={() => {}}
          />
        </div>
        {menu}
      </div>
    </TooltipProvider>
  )
}

function show(text: string, role: NativeChatMessage['role'] = 'assistant', people = false): void {
  render(<Chat role={role} text={text} people={people} />)
}

async function openMenuOn(words: string): Promise<HTMLElement> {
  fireEvent.contextMenu(screen.getByText(words))
  return screen.findByRole('menu')
}

const copyRows = (menu: HTMLElement): string[] =>
  within(menu)
    .getAllByRole('menuitem')
    .map((item) => item.textContent ?? '')
    .filter((label) => label.startsWith('Copy'))

const COPY_SELECTION = /^Copy (\u2318C|Ctrl\+C)/
const MAIL = 'Before.\n\n> Hi Avery,\n>\n> 1. First **point**\n> 2. Second point\n\nAfter.'
const MAIL_COPY = {
  text: 'Hi Avery,\n\n1. First point\n2. Second point',
  html: '<p>Hi Avery,</p><ol start="1"><li>First <strong>point</strong></li><li>Second point</li></ol>'
}

it('copies the selection in both formats from the menu', async () => {
  show(MAIL)
  selectWords('Hi Avery,', 'Second point')
  const menu = await openMenuOn('Second point')
  fireEvent.click(within(menu).getByRole('menuitem', { name: COPY_SELECTION }))
  await waitFor(() => expect(ui.writeClipboardRichText).toHaveBeenCalledTimes(1))
  expect(ui.writeClipboardRichText).toHaveBeenCalledWith(MAIL_COPY)
  expect(ui.writeClipboardText).not.toHaveBeenCalled()
})

it('copies both formats from a chat whose messages have actions of their own', async () => {
  show(MAIL, 'assistant', true)
  selectWords('Hi Avery,', 'Second point')
  const menu = await openMenuOn('Second point')
  fireEvent.click(within(menu).getByRole('menuitem', { name: COPY_SELECTION }))
  await waitFor(() => expect(ui.writeClipboardRichText).toHaveBeenCalledWith(MAIL_COPY))
})

it('offers Copy quote beside a message action menu, whose Copy stays the source', async () => {
  show(MAIL, 'assistant', true)
  const menu = await openMenuOn('Second point')
  expect(copyRows(menu)).toContain('Copy quote')
  fireEvent.click(menu.querySelector('[data-message-menu-copy]')!)
  await waitFor(() => expect(ui.writeClipboardText).toHaveBeenCalledWith(MAIL))
  expect(ui.writeClipboardRichText).not.toHaveBeenCalled()
})

it('copies a quoted passage without its quote or the words around it', async () => {
  show(MAIL)
  const menu = await openMenuOn('Second point')
  expect(copyRows(menu)).toContain('Copy quote')
  fireEvent.click(within(menu).getByRole('menuitem', { name: 'Copy quote' }))
  await waitFor(() => expect(ui.writeClipboardRichText).toHaveBeenCalledWith(MAIL_COPY))
})

it('takes the outermost quote around the press', async () => {
  show('> Outer words\n>\n> > Inner words')
  const menu = await openMenuOn('Inner words')
  fireEvent.click(within(menu).getByRole('menuitem', { name: 'Copy quote' }))
  await waitFor(() =>
    expect(ui.writeClipboardRichText).toHaveBeenCalledWith({
      text: 'Outer words\n\nInner words',
      html: '<p>Outer words</p><blockquote><p>Inner words</p></blockquote>'
    })
  )
})

it('offers Copy quote beside Copy code when the quote holds code', async () => {
  show('> Run this:\n>\n> ```\n> pnpm test\n> ```')
  const menu = await openMenuOn('pnpm test')
  expect(copyRows(menu)).toEqual(expect.arrayContaining(['Copy code', 'Copy quote']))
})

it('offers Copy quote only inside a quote of a reply', async () => {
  show(MAIL)
  expect(copyRows(await openMenuOn('Before.'))).not.toContain('Copy quote')
  cleanup()
  show('> [!NOTE]\n> A callout')
  expect(copyRows(await openMenuOn('A callout'))).not.toContain('Copy quote')
  cleanup()
  show('> What I typed', 'user')
  const menu = await openMenuOn('What I typed')
  expect(copyRows(menu)).not.toContain('Copy quote')
})

it('draws no button on a quote', () => {
  show(MAIL)
  expect(document.querySelector('blockquote')?.querySelector('button')).toBeNull()
  expect(screen.queryByText('Copy quote')).toBeNull()
})

it('still copies the words when the formatted copy is refused', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  ui.writeClipboardRichText.mockRejectedValueOnce(new Error('refused'))
  show(MAIL)
  fireEvent.click(
    within(await openMenuOn('Second point')).getByRole('menuitem', { name: 'Copy quote' })
  )
  await waitFor(() => expect(ui.writeClipboardText).toHaveBeenCalledWith(MAIL_COPY.text))
  expect(warn).toHaveBeenCalled()
  warn.mockRestore()
})

it('copies plain text from the menu, as before, once switched off', async () => {
  RICH_CHAT_COPY.enabled = false
  show(MAIL)
  selectWords('Hi Avery,', 'Second point')
  const menu = await openMenuOn('Second point')
  expect(copyRows(menu)).not.toContain('Copy quote')
  fireEvent.click(within(menu).getByRole('menuitem', { name: COPY_SELECTION }))
  await waitFor(() => expect(ui.writeClipboardText).toHaveBeenCalledTimes(1))
  expect(ui.writeClipboardRichText).not.toHaveBeenCalled()
})
