// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CLIPBOARD_TEXT_WRITE_TOO_LARGE_ERROR } from '../../../../../shared/clipboard/clipboard-text'
import {
  copyClipboardRichTextViaExecCommand,
  copyClipboardTextViaExecCommand
} from './web-clipboard-copy-fallback'
import { writeWebClipboardRichText } from './web-clipboard-rich-text'

const content = { text: '1. One\n2. Two', html: '<ol><li>One</li><li>Two</li></ol>' }

class TestClipboardItem {
  constructor(readonly parts: Record<string, Blob>) {}
}

/** The browser's copy command: a copy event from the page's focus, whose data is what lands. */
function copyCommand(from: Element): { command: () => boolean; copied: Record<string, string> } {
  const copied: Record<string, string> = {}
  const command = vi.fn(() => {
    const event = new Event('copy', { bubbles: true, cancelable: true })
    Object.assign(event, {
      clipboardData: { setData: (type: string, data: string) => void (copied[type] = data) }
    })
    from.dispatchEvent(event)
    return true
  })
  return { command, copied }
}

let write: ReturnType<typeof vi.fn>
let writeText: ReturnType<typeof vi.fn>
let chat: HTMLElement

function stubClipboard(clipboard: object | undefined): void {
  vi.stubGlobal('navigator', { ...navigator, clipboard })
}

beforeEach(() => {
  write = vi.fn(async () => {})
  writeText = vi.fn(async () => {})
  stubClipboard({ write, writeText })
  vi.stubGlobal('ClipboardItem', TestClipboardItem)
  document.body.innerHTML = '<div id="chat"><p>Selected words</p></div>'
  chat = document.querySelector<HTMLElement>('#chat')!
  // As the chat does: its handler sits on the page above the transcript and writes the selection.
  chat.addEventListener('copy', (event) => {
    event.clipboardData?.setData('text/plain', 'Selected words')
    event.clipboardData?.setData('text/html', '<p>Selected words</p>')
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  Reflect.deleteProperty(document, 'execCommand')
  Reflect.deleteProperty(window, '__KNOTPORT_TAURI_TRANSPORT__')
})

describe('writeWebClipboardRichText', () => {
  it('puts both formats in one clipboard item', async () => {
    await writeWebClipboardRichText(content)
    expect(write).toHaveBeenCalledTimes(1)
    const items: TestClipboardItem[] = write.mock.calls[0]![0]
    expect(items).toHaveLength(1)
    const { parts } = items[0]!
    expect(Object.keys(parts).sort()).toEqual(['text/html', 'text/plain'])
    expect(await parts['text/plain']!.text()).toBe(content.text)
    expect(await parts['text/html']!.text()).toBe(content.html)
    expect(writeText).not.toHaveBeenCalled()
  })

  it.each([
    ['plain HTTP, where the page has no clipboard', undefined],
    [
      'a clipboard that refuses',
      { write: vi.fn().mockRejectedValue(new Error('denied')), writeText: vi.fn() }
    ]
  ])('copies both formats with the copy command on %s', async (_, clipboard) => {
    stubClipboard(clipboard)
    const { command, copied } = copyCommand(chat.firstElementChild!)
    Reflect.set(document, 'execCommand', command)
    await writeWebClipboardRichText(content)
    expect(copied).toEqual({ 'text/plain': content.text, 'text/html': content.html })
  })

  it('counts both formats against one limit, in the bytes they take', async () => {
    const words = '\u4f60\u597d'.repeat(1_500_000)
    await expect(writeWebClipboardRichText({ text: words, html: words })).rejects.toThrow(
      CLIPBOARD_TEXT_WRITE_TOO_LARGE_ERROR
    )
    expect(write).not.toHaveBeenCalled()
    expect(writeText).not.toHaveBeenCalled()
  })

  it('writes the words where only those are taken', async () => {
    vi.stubGlobal('ClipboardItem', undefined)
    await writeWebClipboardRichText(content)
    expect(write).not.toHaveBeenCalled()
    expect(writeText).toHaveBeenCalledExactlyOnceWith(content.text)
  })

  it('gives the native shell the words, which is all its bridge takes', async () => {
    const native = vi.fn(async () => {})
    Reflect.set(window, '__KNOTPORT_TAURI_TRANSPORT__', { clipboard: { writeText: native } })
    await writeWebClipboardRichText(content)
    expect(native).toHaveBeenCalledExactlyOnceWith(content.text)
    expect(write).not.toHaveBeenCalled()
    expect(writeText).not.toHaveBeenCalled()
  })
})

describe('the copy command', () => {
  it('copies what a button asks for and not what is selected in the chat', () => {
    const { command, copied } = copyCommand(chat.firstElementChild!)
    Reflect.set(document, 'execCommand', command)
    expect(copyClipboardTextViaExecCommand('pnpm test')).toBe(true)
    expect(copied).toEqual({ 'text/plain': 'pnpm test', 'text/html': '' })
  })

  it('leaves later copies to the page', () => {
    const { command, copied } = copyCommand(chat.firstElementChild!)
    Reflect.set(document, 'execCommand', command)
    copyClipboardRichTextViaExecCommand(content)
    command()
    expect(copied['text/plain']).toBe('Selected words')
  })

  it('says so when no copy event came', () => {
    Reflect.set(
      document,
      'execCommand',
      vi.fn(() => true)
    )
    expect(copyClipboardTextViaExecCommand('words')).toBe(false)
  })
})
