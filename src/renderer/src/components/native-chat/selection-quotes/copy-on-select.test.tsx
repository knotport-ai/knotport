// @vitest-environment happy-dom
import { useRef } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { getDefaultSettings } from '../../../../../shared/knotport-profiles/constants'
import { selectWords } from '../../../../../shared/native-chat/copy/rich-copy-dom.test-fixture'
import * as reader from '../../../../../shared/native-chat/copy/rich-copy-dom-reader'
import { RICH_CHAT_COPY } from '../../../../../shared/native-chat/copy/rich-copy-switch'
import { useAppStore } from '@/store'
import { NativeChatMarkdown } from '../markdown/NativeChatMarkdown'
import { NativeChatSelectionQuote, type NativeChatQuoteTarget } from './NativeChatSelectionQuote'

const ui = {
  writeClipboardText: vi.fn(async (_text: string) => {}),
  writeClipboardRichText: vi.fn(async (_content: { text: string; html: string }) => {})
}
const appendText = vi.fn()
const previousApi = window.api
const previousSettings = useAppStore.getState().settings

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(window, { api: { ...previousApi, ui: { ...previousApi?.ui, ...ui } } })
})

afterEach(() => {
  cleanup()
  document.getSelection()?.removeAllRanges()
  RICH_CHAT_COPY.enabled = true
  useAppStore.setState({ settings: previousSettings })
  window.api = previousApi
})

function Chat({ content }: { content: string }): React.JSX.Element {
  const rootRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<NativeChatQuoteTarget>({ acceptsText: () => true, appendText })
  return (
    <TooltipProvider>
      <div ref={rootRef}>
        <div data-native-chat-scroll>
          <div data-native-chat-quote-source>
            <NativeChatMarkdown rowKey="m" content={content} variant="document" streaming={false} />
          </div>
        </div>
        <NativeChatSelectionQuote rootRef={rootRef} composerRef={composerRef} enabled />
      </div>
    </TooltipProvider>
  )
}

function show(content: string, copyOnSelect: boolean): void {
  useAppStore.setState({
    settings: {
      ...getDefaultSettings('/example/workspace'),
      terminalClipboardOnSelect: copyOnSelect
    }
  })
  render(<Chat content={content} />)
}

function drag(from: string, to: string): void {
  act(() => {
    selectWords(from, to)
    document.dispatchEvent(new Event('selectionchange'))
  })
}

const LIST = 'Intro\n\n1. One **bold**\n2. Two\n\nOutro'

it('copies both formats once the selection settles', async () => {
  show(LIST, true)
  drag('One', 'Two')
  fireEvent.mouseUp(window, { button: 0 })
  await waitFor(() =>
    expect(ui.writeClipboardRichText).toHaveBeenCalledWith({
      text: '1. One bold\n2. Two',
      html: '<ol start="1"><li>One <strong>bold</strong></li><li>Two</li></ol>'
    })
  )
  expect(ui.writeClipboardRichText).toHaveBeenCalledTimes(1)
  expect(ui.writeClipboardText).not.toHaveBeenCalled()
})

it('reads nothing while the selection is still being dragged', () => {
  const read = vi.spyOn(reader, 'readRichCopyRange')
  show(LIST, true)
  for (const end of ['One', 'bold', 'Two', 'Outro', 'Two']) {
    drag('Intro', end)
  }
  expect(read).not.toHaveBeenCalled()
  expect(ui.writeClipboardRichText).not.toHaveBeenCalled()
  fireEvent.mouseUp(window, { button: 0 })
  expect(read).toHaveBeenCalledTimes(1)
  read.mockRestore()
})

it('copies nothing on its own unless copy on select is on', () => {
  const read = vi.spyOn(reader, 'readRichCopyRange')
  show(LIST, false)
  drag('One', 'Two')
  fireEvent.mouseUp(window, { button: 0 })
  expect(read).not.toHaveBeenCalled()
  expect(ui.writeClipboardRichText).not.toHaveBeenCalled()
  expect(ui.writeClipboardText).not.toHaveBeenCalled()
  read.mockRestore()
})

it.each([
  ['a list', LIST, 'One', 'Two'],
  ['code', 'Run\n\n```\nls\n  pwd\n```\n\nEnd', 'ls', 'pwd'],
  ['a formula', 'Let $x^2$ be, or\n\n$$\ny = 1\n$$\n\nEnd', 'Let', 'End']
])(
  'quotes %s into the composer the same with the switch on and off',
  async (_, source, from, to) => {
    const quotes: unknown[] = []
    for (const enabled of [true, false]) {
      RICH_CHAT_COPY.enabled = enabled
      show(source, true)
      drag(from, to)
      fireEvent.mouseUp(window, { button: 0 })
      fireEvent.click(await screen.findByRole('button', { name: 'Add to chat' }))
      quotes.push(appendText.mock.lastCall?.[0])
      cleanup()
    }
    expect(quotes[0]).toMatch(/^> /)
    expect(quotes[1]).toBe(quotes[0])
  }
)
