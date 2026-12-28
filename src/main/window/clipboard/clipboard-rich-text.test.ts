import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  assertClipboardTextWriteWithinLimitWithYield,
  CLIPBOARD_TEXT_WRITE_MAX_BYTES,
  CLIPBOARD_TEXT_WRITE_TOO_LARGE_ERROR
} from '../../../shared/clipboard/clipboard-text'
import type { IpcHandleListener } from '../../ipc/lazy-ipc-handle-group'
import { writeClipboardRichText } from './clipboard-formats'
import { registerClipboardHandlers } from './clipboard-ipc-handlers'
import { createClipboardPublisher } from './clipboard-text-publisher'

type Items = { data: Record<string, Blob> }[]

const mocks = vi.hoisted(() => ({
  trusted: true,
  write: vi.fn(async (_items: Items) => {})
}))

vi.mock('electron', () => ({
  app: {
    getPath: () => '',
    isPackaged: false,
    getAppPath: () => '',
    commandLine: { getSwitchValue: () => '' }
  },
  clipboard: { write: mocks.write },
  ClipboardItem: class {
    constructor(readonly data: Record<string, Blob>) {}
  },
  ipcMain: { handle: vi.fn(), removeHandler: vi.fn() },
  nativeImage: {}
}))
vi.mock('./clipboard-ipc-sender-trust', () => {
  const assertTrusted = (): void => {
    if (!mocks.trusted) {
      throw new Error('Unauthorized clipboard IPC sender')
    }
  }
  return {
    isTrustedClipboardSender: () => mocks.trusted,
    assertTrustedClipboardTextSender: assertTrusted,
    assertTrustedClipboardSender: assertTrusted
  }
})

beforeEach(() => {
  mocks.trusted = true
  mocks.write.mockReset().mockResolvedValue(undefined)
})

/** What one write of the native clipboard put there. */
async function written(call = 0): Promise<Record<string, string>> {
  const [items] = mocks.write.mock.calls[call]!
  expect(items).toHaveLength(1)
  return Object.fromEntries(
    await Promise.all(
      Object.entries(items[0]!.data).map(async ([type, blob]) => [type, await blob.text()] as const)
    )
  )
}

function publisher(overrides: Partial<Parameters<typeof createClipboardPublisher>[0]> = {}) {
  const log: string[] = []
  const deps = {
    isWayland: () => false,
    helperPath: () => 'helper',
    run: vi.fn(async () => ({
      code: 0,
      signal: null,
      stdout: '',
      stderr: '',
      timedOut: false
    })),
    clearCache: vi.fn(),
    write: vi.fn(async (text: string) => void log.push(`text:${text}`)),
    writeRich: vi.fn(async (text: string, html: string) => void log.push(`rich:${text}|${html}`)),
    validate: async (text: string) => text,
    ...overrides
  }
  return { log, deps, ...createClipboardPublisher(deps) }
}

describe('writing words and HTML in one copy', () => {
  it('puts both formats in one item, letter for letter', async () => {
    const text = '1. \u4f60\u597d \u03bb = 0.1\u20130.5\n2. \u201cquotes\u201d \ud83d\ude42'
    const html =
      '<ol start="1"><li>\u4f60\u597d \u03bb = 0.1\u20130.5</li><li>\u201cquotes\u201d \ud83d\ude42</li></ol>'
    await writeClipboardRichText(text, html)
    expect(mocks.write).toHaveBeenCalledTimes(1)
    expect(await written()).toEqual({ 'text/plain': text, 'text/html': html })
  })

  it('takes its turn among other copies, so the last one asked for is the one that stays', async () => {
    let release = (): void => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const { log, publishText, publishRichText } = publisher({
      validate: async (text) => {
        if (text === 'first') {
          await gate
        }
        return text
      }
    })
    const copies = [
      publishText('first', 'ordinary'),
      publishRichText('second', '<p>second</p>'),
      publishText('third', 'ordinary')
    ]
    release()
    await Promise.all(copies)
    expect(log).toEqual(['text:first', 'rich:second|<p>second</p>', 'text:third'])
  })

  it('goes on after a copy that failed', async () => {
    const { log, publishText, publishRichText } = publisher({
      writeRich: async () => {
        throw new Error('refused')
      }
    })
    const failed = publishRichText('a', '<p>a</p>')
    const next = publishText('b', 'ordinary')
    await expect(failed).rejects.toThrow('refused')
    await next
    expect(log).toEqual(['text:b'])
  })

  it('refuses anything but strings, and more than one copy may hold', async () => {
    const { deps, publishRichText } = publisher()
    await expect(publishRichText('a', undefined)).rejects.toThrow('must be strings')
    await expect(publishRichText({ text: 'a' }, '<p>a</p>')).rejects.toThrow('must be strings')
    const half = 'x'.repeat(CLIPBOARD_TEXT_WRITE_MAX_BYTES / 2 + 1)
    await expect(publishRichText(half, half)).rejects.toThrow()
    expect(deps.writeRich).not.toHaveBeenCalled()
  })

  it('counts both formats against one limit, in the bytes they take', async () => {
    const { deps, publishRichText } = publisher({
      validate: assertClipboardTextWriteWithinLimitWithYield
    })
    // Three bytes to a letter, so each fits on its own and both fit as counted in letters.
    const words = '\u4f60\u597d'.repeat(1_500_000)
    await expect(publishRichText(words, words)).rejects.toThrow(
      CLIPBOARD_TEXT_WRITE_TOO_LARGE_ERROR
    )
    expect(deps.writeRich).not.toHaveBeenCalled()

    const rest = 'x'.repeat(CLIPBOARD_TEXT_WRITE_MAX_BYTES - words.length * 3)
    await expect(publishRichText(words, `${rest}x`)).rejects.toThrow()
    await publishRichText(words, rest)
    expect(deps.writeRich).toHaveBeenCalledExactlyOnceWith(words, rest)
  })

  it('writes the words alone on Wayland, through the helper that keeps them there', async () => {
    const { deps, publishRichText } = publisher({ isWayland: () => true })
    await publishRichText('1. One', '<ol start="1"><li>One</li></ol>')
    expect(deps.run).toHaveBeenCalledWith(expect.objectContaining({ input: '1. One' }))
    expect(deps.writeRich).not.toHaveBeenCalled()
    expect(deps.write).not.toHaveBeenCalled()
  })
})

describe('the clipboard:writeRichText channel', () => {
  function channel(): (args?: unknown) => Promise<unknown> {
    const listeners = new Map<string, IpcHandleListener>()
    registerClipboardHandlers(
      async (path) => path,
      {},
      { handle: (name: string, listener: IpcHandleListener) => void listeners.set(name, listener) }
    )
    const listener = listeners.get('clipboard:writeRichText')
    if (!listener) {
      throw new Error('Expected the channel to be registered')
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the sender check, which alone reads the event, is mocked.
    return async (args) => listener({} as never, args)
  }

  it('writes what a page of the app asks for', async () => {
    await channel()({ text: 'One', html: '<p>One</p>' })
    expect(await written()).toEqual({ 'text/plain': 'One', 'text/html': '<p>One</p>' })
  })

  it('refuses any other page, and a request without both formats', async () => {
    await expect(channel()()).rejects.toThrow('must be strings')
    await expect(channel()({ text: 'One' })).rejects.toThrow('must be strings')
    mocks.trusted = false
    await expect(channel()({ text: 'One', html: '<p>One</p>' })).rejects.toThrow('Unauthorized')
    expect(mocks.write).not.toHaveBeenCalled()
  })
})
