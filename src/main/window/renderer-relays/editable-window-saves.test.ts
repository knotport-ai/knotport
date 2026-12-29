import { EventEmitter } from 'node:events'
import type { BrowserWindow, WebContents } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  saveEditableWindowsForUpdate,
  setEditableWindowCloseConfirmed,
  trackEditableWindow,
  type WindowSaveResult
} from './editable-window-saves'

type Answer = 'saved' | 'failed' | 'unknown'

const { answers, saves, released } = vi.hoisted(() => {
  const answers = new Map<unknown, () => Answer | Promise<Answer>>()
  const saves: unknown[] = []
  const released: unknown[] = []
  return { answers, saves, released }
})
vi.mock('./native-unload-coordinator', () => ({
  saveRendererForUpdate: async (contents: unknown) => {
    saves.push(contents)
    const outcome = (await answers.get(contents)?.()) ?? 'saved'
    return outcome === 'saved' ? { outcome, release: () => released.push(contents) } : { outcome }
  }
}))

let install = new AbortController()
const save = (closedMustConfirm = true): Promise<WindowSaveResult> =>
  saveEditableWindowsForUpdate(closedMustConfirm, install.signal)

type TestWindow = { contents: WebContents; close: (confirmed: boolean) => void }
const open = new Set<TestWindow>()

function openWindow(
  holdsDocuments: boolean,
  answer: () => Answer | Promise<Answer> = () => 'saved'
): TestWindow {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the tracker only compares pages by identity.
  const contents = {} as WebContents
  const window = Object.assign(new EventEmitter(), { webContents: contents })
  answers.set(contents, answer)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the tracker reads only webContents and the closed event.
  trackEditableWindow(window as unknown as BrowserWindow, { holdsDocuments })
  const handle: TestWindow = {
    contents,
    close: (confirmed) => {
      setEditableWindowCloseConfirmed(contents, confirmed)
      open.delete(handle)
      window.emit('closed')
    }
  }
  open.add(handle)
  return handle
}

afterEach(() => {
  install = new AbortController()
  // A later main window answers for the documents of an earlier one.
  openWindow(true)
  for (const window of open) {
    window.close(true)
  }
  answers.clear()
  saves.length = 0
  released.length = 0
})

describe('saving every editable window for an update', () => {
  it('saves them all and releases them together', async () => {
    const main = openWindow(true)
    const popout = openWindow(false)
    const result = await save()
    expect(saves).toEqual([main.contents, popout.contents])
    expect(result.outcome).toBe('saved')
    if (result.outcome === 'saved') {
      expect(result.windows.covered()).toBe(true)
      expect(released).toEqual([])
      result.windows.release()
      result.windows.release()
    }
    expect(released).toEqual([main.contents, popout.contents])
  })

  it.each(['failed', 'unknown'] as const)(
    'gives the saved windows back when another answers %s',
    async (outcome) => {
      const main = openWindow(true)
      openWindow(false, () => outcome)
      await expect(save()).resolves.toEqual({ outcome })
      expect(released).toEqual([main.contents])
    }
  )

  it('includes a window that opens while the others save', async () => {
    let late: TestWindow | null = null
    const main = openWindow(true, () => {
      late ??= openWindow(false)
      return 'saved'
    })
    await expect(save()).resolves.toMatchObject({ outcome: 'saved' })
    expect(saves).toEqual([main.contents, late!.contents])
  })

  it('gives saved windows back at once when the install ends, and saves no more', async () => {
    const main = openWindow(true)
    const slow = Promise.withResolvers<Answer>()
    const popout = openWindow(false, () => slow.promise)
    openWindow(false)
    const result = save()
    await vi.waitFor(() => expect(saves).toEqual([main.contents, popout.contents]))
    install.abort()
    expect(released).toEqual([main.contents])
    slow.resolve('saved')
    await expect(result).resolves.toEqual({ outcome: 'unknown' })
    expect(released).toEqual([main.contents, popout.contents])
    expect(saves).toEqual([main.contents, popout.contents])
  })

  it('no longer covers the windows once another opens', async () => {
    openWindow(true)
    const result = await save()
    openWindow(false)
    expect(result.outcome === 'saved' && result.windows.covered()).toBe(false)
  })

  it('goes on without a window that closes instead of answering', async () => {
    openWindow(true)
    const popout: TestWindow = openWindow(false, () => {
      popout.close(false)
      return 'unknown'
    })
    await expect(save()).resolves.toMatchObject({ outcome: 'saved' })
  })

  it('needs the last closed document window to have confirmed its close', async () => {
    openWindow(true).close(true)
    await expect(save()).resolves.toMatchObject({ outcome: 'saved' })

    openWindow(true).close(false)
    await expect(save()).resolves.toEqual({ outcome: 'unknown' })
    // A headless server has no window to answer.
    const headless = await save(false)
    expect(headless.outcome === 'saved' && headless.windows.covered()).toBe(true)

    openWindow(true)
    await expect(save()).resolves.toMatchObject({ outcome: 'saved' })
  })
})
