// Whether a banner reached the system, as the desktop's own surface says it: that is what decides whether
// an alert still has to be shown here.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ChosenNotificationSound } from './electron-notification-chosen-sound'

type Edges = {
  supported: boolean
  /** Whether the notification service of this Linux answers. */
  service: boolean
  /** The banner the system was given, or its refusal. */
  onShow: (banner: { title: string; silent: boolean; emit: (name: string) => void }) => void
  shown: string[]
  sound: null | (() => Promise<ChosenNotificationSound>)
}
const edges = vi.hoisted((): Edges => ({
  supported: true,
  service: true,
  onShow: () => {},
  shown: [],
  sound: null
}))
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  class Notification extends EventEmitter {
    static isSupported = (): boolean => edges.supported
    readonly title: string
    readonly silent: boolean
    constructor({ title, silent }: { title: string; silent: boolean }) {
      super()
      this.title = title
      this.silent = silent
    }
    show(): void {
      edges.shown.push(this.title)
      edges.onShow(this)
    }
    close(): void {}
  }
  return {
    Notification,
    BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
    powerMonitor: {},
    webContents: { getAllWebContents: () => [] },
    app: { on: () => undefined, whenReady: async () => undefined, getPath: () => '' },
    ipcMain: { on: () => undefined, handle: () => undefined },
    nativeImage: {},
    net: {},
    session: {},
    screen: {}
  }
})
vi.mock('@knotport/process-host', async (original) => ({
  ...(await original<object>()),
  runProcess: async () => ({ code: edges.service ? 0 : 1, timedOut: false })
}))
vi.mock('./electron-notification-chosen-sound', () => ({
  resolveChosenNotificationSound: () => edges.sound?.() ?? { silent: false }
}))

const { electronRuntimeDesktopSurface: surface } =
  await import('./electron-runtime-desktop-surface')

const platform = (name: NodeJS.Platform): void =>
  void vi.spyOn(process, 'platform', 'get').mockReturnValue(name)
beforeEach(() => {
  Object.assign(edges, { supported: true, service: true, onShow: () => {}, sound: null })
  edges.shown.length = 0
})
afterEach(() => void vi.restoreAllMocks())

const banner = { title: 'Docs asked you', body: 'Which one?' }

it('is told at once where the system takes banners as they come, or takes none', () => {
  platform('darwin')
  expect(surface.showNotification(banner)).toBe(true)
  edges.supported = false
  expect(surface.showNotification(banner)).toBe(false)
  expect(edges.shown).toEqual(['Docs asked you'])
})

it.each([
  ['took it', true, () => {}, true],
  ['does not answer', false, () => {}, false],
  ['refused it', true, ({ emit }: { emit: (name: string) => void }) => emit('failed'), false],
  [
    'broke over it',
    true,
    () => {
      throw new Error('No bus')
    },
    false
  ]
])('waits on Linux until its notification service %s', async (_, service, onShow, shown) => {
  platform('linux')
  edges.service = service
  edges.onShow = (given) => onShow({ emit: (name) => given.emit(name) })
  const outcome = surface.showNotification(banner)
  expect(outcome).toBeInstanceOf(Promise)
  expect(await outcome).toBe(shown)
})

it('waits for the sound the owner chose, and is not shown before it is known', async () => {
  platform('darwin')
  let choose: (sound: ChosenNotificationSound) => void = () => undefined
  const play = vi.fn()
  edges.sound = () => new Promise((resolve) => (choose = resolve))
  const outcome = surface.showNotification(banner)
  expect(edges.shown).toEqual([])
  choose({ silent: true, play })
  expect(await outcome).toBe(true)
  expect(edges.shown).toHaveLength(1)
  expect(play).toHaveBeenCalledOnce()

  // Both at once: chosen sounds and a service that does not answer.
  platform('linux')
  edges.service = false
  edges.sound = async () => ({ silent: false })
  expect(await surface.showNotification(banner)).toBe(false)

  edges.sound = () => Promise.reject(new Error('The helper is gone'))
  await expect(surface.showNotification(banner)).rejects.toThrow('The helper is gone')
})

it('needs no other try for what was answered while its sound was read', async () => {
  platform('darwin')
  const answered = new AbortController()
  edges.sound = async () => ({ silent: false })
  const outcome = surface.showNotification({ ...banner, signal: answered.signal })
  answered.abort()
  expect(await outcome).toBe(true)
  expect(edges.shown).toEqual([])
})
