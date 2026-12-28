import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { RICH_CHAT_COPY } from '../../../../shared/native-chat/copy/rich-copy-switch'
import { writeClipboardRichContent } from './clipboard-rich-text'

const ui = { writeClipboardText: vi.fn(), writeClipboardRichText: vi.fn() }
const content = { text: 'words', html: '<p>words</p>' }

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('window', { api: { ui } })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  RICH_CHAT_COPY.enabled = true
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('writes both formats in one call', async () => {
  await writeClipboardRichContent(content)
  expect(ui.writeClipboardRichText).toHaveBeenCalledExactlyOnceWith(content)
  expect(ui.writeClipboardText).not.toHaveBeenCalled()
})

it('writes the words alone, with a note in the log, when both are refused', async () => {
  ui.writeClipboardRichText.mockRejectedValue(new Error('refused'))
  await writeClipboardRichContent(content)
  expect(ui.writeClipboardText).toHaveBeenCalledExactlyOnceWith('words')
  expect(console.warn).toHaveBeenCalledOnce()
})

it('tells its caller when nothing could be written', async () => {
  ui.writeClipboardRichText.mockRejectedValue(new Error('refused'))
  ui.writeClipboardText.mockRejectedValue(new Error('still refused'))
  await expect(writeClipboardRichContent(content)).rejects.toThrow('still refused')
})

it('writes the words alone once switched off', async () => {
  RICH_CHAT_COPY.enabled = false
  await writeClipboardRichContent(content)
  expect(ui.writeClipboardRichText).not.toHaveBeenCalled()
  expect(ui.writeClipboardText).toHaveBeenCalledExactlyOnceWith('words')
})
