// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { MessageRow } from '../../messages/rows/NativeChatMessageRow'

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
  window.api = previousApi
})

function row(
  text: string,
  { role = 'assistant', working = false }: { role?: NativeChatMessage['role']; working?: boolean }
): React.JSX.Element {
  return (
    <TooltipProvider>
      <MessageRow
        message={{ id: 'm', role, source: 'hook', timestamp: 1, blocks: [{ type: 'text', text }] }}
        expandSignal={false}
        activeTurnIsWorking={working}
        trailingRun
        onScrollMessageToTop={() => {}}
      />
    </TooltipProvider>
  )
}

const drafts = (): NodeListOf<Element> => document.querySelectorAll('[data-native-chat-draft]')
const copyButton = (): HTMLButtonElement => screen.getByRole('button', { name: 'Copy draft' })

const MAIL = 'Hi Avery,\n\n1. First **point**\n4. Fourth point\n\nBest,\nMira'
const COPY = {
  text: 'Hi Avery,\n\n1. First point\n4. Fourth point\n\nBest,\nMira',
  html: '<p>Hi Avery,</p><ol start="1"><li>First <strong>point</strong></li></ol><ol start="4"><li>Fourth point</li></ol><p>Best,<br>Mira</p>'
}

it.each(['draft', 'email', 'Draft'])('draws a %s fence as a draft with one Copy', (language) => {
  render(row(`Here it is.\n\n\`\`\`${language}\n${MAIL}\n\`\`\`\n\nWhat I changed.`, {}))
  expect(drafts()).toHaveLength(1)
  expect(drafts()[0]!.querySelector('ol')?.children).toHaveLength(2)
  expect(drafts()[0]!.textContent).not.toContain('What I changed.')
  expect(document.querySelector('[data-native-chat-code-block]')).toBeNull()
  expect(copyButton().disabled).toBe(false)
})

it('copies exactly the draft, in both formats, and says so', async () => {
  render(row(`Here it is.\n\n\`\`\`draft\n${MAIL}\n\`\`\`\n\nWhat I changed.`, {}))
  fireEvent.click(copyButton())
  await waitFor(() => expect(ui.writeClipboardRichText).toHaveBeenCalledWith(COPY))
  await waitFor(() =>
    expect(drafts()[0]!.querySelector('[role="status"]')?.textContent).toBe('Copied')
  )
})

it('says nothing was copied when the clipboard refuses', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  ui.writeClipboardRichText.mockRejectedValueOnce(new Error('refused'))
  ui.writeClipboardText.mockRejectedValueOnce(new Error('refused'))
  render(row(`\`\`\`draft\n${MAIL}\n\`\`\``, {}))
  fireEvent.click(copyButton())
  await waitFor(() => expect(ui.writeClipboardText).toHaveBeenCalledWith(COPY.text))
  expect(drafts()[0]!.querySelector('[role="status"]')?.textContent).toBe('')
  warn.mockRestore()
})

it('keeps one header and one disabled button while the draft streams, until its fence closes', async () => {
  const open = `Here it is.\n\n\`\`\`draft\n`
  const { rerender } = render(row(`${open}Hi Avery,`, { working: true }))
  const header = drafts()[0]!.firstElementChild
  const button = copyButton()
  expect(button.disabled).toBe(true)
  fireEvent.click(button)
  expect(ui.writeClipboardRichText).not.toHaveBeenCalled()

  rerender(row(`${open}${MAIL}`, { working: true }))
  expect(copyButton().disabled).toBe(true)

  rerender(row(`${open}${MAIL}\n\`\`\`\n\nWhat`, { working: true }))
  // Streamed words are drawn at a steady pace, so the closing line takes a moment to arrive.
  await waitFor(() => expect(copyButton().disabled).toBe(false))
  expect(drafts()[0]!.firstElementChild).toBe(header)
  expect(copyButton()).toBe(button)
})

it('enables the button when the reply ends without closing its fence', () => {
  const text = `\`\`\`draft\n${MAIL}`
  const { rerender } = render(row(text, { working: true }))
  expect(copyButton().disabled).toBe(true)
  rerender(row(text, { working: false }))
  expect(copyButton().disabled).toBe(false)
})

it('leaves a draft with no words nothing to copy', () => {
  render(row('```draft\n\n```', {}))
  expect(copyButton().disabled).toBe(true)
})

it.each(['user', 'system'] as const)('shows a %s message its draft as plain code', (role) => {
  render(row(`\`\`\`draft\n${MAIL}\n\`\`\``, { role }))
  expect(drafts()).toHaveLength(0)
  expect(document.body.textContent).toContain('4. Fourth point')
})

it('keeps a draft inside a quote or list as readable code', () => {
  render(row('> ```draft\n> Hi Avery\n> ```\n\n- Item\n\n  ```draft\n  Hi Riya\n  ```\n\nEnd', {}))
  expect(drafts()).toHaveLength(0)
  expect(document.querySelectorAll('[data-native-chat-code-block]')).toHaveLength(2)
})

it.each([
  ['on the line of its item', '- ~~~ts\n  let a\n  ~~~\n\n'],
  ['on the line of a numbered item', '1. ```ts\n   let a\n   ```\n\n'],
  ['under its item', '- One\n\n  ```ts\n  let a\n  ```\n\n'],
  ['in an item of an item', '- One\n  - ```ts\n    let a\n    ```\n\n'],
  ['in an item that ends before the code does', '- ```ts\n  let a\n\nThen:\n\n'],
  ['in a quote that ends before the code does', '> ```ts\n> let a\n\n'],
  ['in a longer fence', '````md\n```draft\nlet a\n```\n````\n\n'],
  ['within a line', '```let a``` is code.\n\n']
])('draws the draft after code that opens %s', async (_, before) => {
  const text = `${before}\`\`\`draft\n${MAIL}\n\`\`\`\n\nEnd`
  const { unmount } = render(row(text, {}))
  expect(drafts()).toHaveLength(1)
  expect(drafts()[0]!.textContent).not.toContain('let a')
  expect(document.body.textContent).toContain('let a')
  expect(copyButton().disabled).toBe(false)
  unmount()

  // The same while it arrives, piece by piece.
  const { rerender } = render(row(before, { working: true }))
  rerender(row(text.slice(0, -10), { working: true }))
  await waitFor(() => expect(drafts()).toHaveLength(1))
  expect(copyButton().disabled).toBe(true)
  rerender(row(text, { working: true }))
  await waitFor(() => expect(copyButton().disabled).toBe(false))
})

it('draws a draft and a visual of one reply each as itself', () => {
  render(
    row('```draft\nHi\n```\n\n```kp-ui\n<Text>Two figures</Text>\n```\n\n```ts\nlet a\n```', {})
  )
  expect(drafts()).toHaveLength(1)
  expect(document.querySelectorAll('[data-kp-ui-block]')).toHaveLength(1)
  expect(document.querySelectorAll('[data-native-chat-code-block]')).toHaveLength(1)
})
