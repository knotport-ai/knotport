import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { inflateSync } from 'node:zlib'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'

type BitmapRep = {
  width: number
  height: number
  bitmap: Buffer
}

class FakeNativeImage {
  private readonly reps = new Map<number, BitmapRep>()
  private template = false

  constructor(rep?: BitmapRep) {
    if (rep && rep.width > 0 && rep.height > 0) {
      this.reps.set(1, { ...rep, bitmap: Buffer.from(rep.bitmap) })
    }
  }

  isEmpty(): boolean {
    return this.reps.size === 0
  }

  getSize(): { width: number; height: number } {
    const base = this.reps.get(1)
    return base ? { width: base.width, height: base.height } : { width: 0, height: 0 }
  }

  getScaleFactors(): number[] {
    return [...this.reps.keys()].sort((a, b) => a - b)
  }

  setTemplateImage(option: boolean): void {
    this.template = option
  }

  isTemplateImage(): boolean {
    return this.template
  }

  toBitmap(opts?: { scaleFactor?: number }): Buffer {
    const rep = this.reps.get(opts?.scaleFactor ?? 1)
    return rep ? Buffer.from(rep.bitmap) : Buffer.alloc(0)
  }

  toDataURL(opts?: { scaleFactor?: number }): string {
    const rep = this.reps.get(opts?.scaleFactor ?? 1)
    if (!rep) {
      return 'data:image/png;base64,'
    }
    const header = Buffer.alloc(8)
    header.writeUInt32BE(rep.width, 0)
    header.writeUInt32BE(rep.height, 4)
    return `data:image/png;base64,${Buffer.concat([header, rep.bitmap]).toString('base64')}`
  }

  addRepresentation(opts: { scaleFactor?: number; dataURL?: string }): void {
    const scale = opts.scaleFactor ?? 1
    const prefix = 'data:image/png;base64,'
    if (!opts.dataURL?.startsWith(prefix)) {
      throw new Error('Expected PNG dataURL representation')
    }
    const payload = Buffer.from(opts.dataURL.slice(prefix.length), 'base64')
    const width = payload.readUInt32BE(0)
    const height = payload.readUInt32BE(4)
    const bitmap = payload.subarray(8)
    if (width <= 0 || height <= 0 || bitmap.length !== width * height * 4) {
      throw new Error('Malformed representation bitmap')
    }
    this.reps.set(scale, { width, height, bitmap: Buffer.from(bitmap) })
  }
}

const trayState = vi.hoisted(
  (): {
    createdImages: FakeNativeImage[]
    lastImage: FakeNativeImage | null
    lastTooltip: string
    title: string
  } => ({
    createdImages: [],
    lastImage: null,
    lastTooltip: '',
    title: ''
  })
)

vi.mock('electron', () => ({
  Menu: { buildFromTemplate: vi.fn(() => ({})) },
  Tray: class {
    constructor(image: FakeNativeImage) {
      trayState.createdImages.push(image)
      trayState.lastImage = image
    }
    setImage(image: FakeNativeImage): void {
      trayState.lastImage = image
    }
    setTitle(title: string): void {
      trayState.title = title
    }
    setToolTip(tooltip: string): void {
      trayState.lastTooltip = tooltip
    }
    setContextMenu = vi.fn()
    on = vi.fn()
    isDestroyed = (): boolean => false
    destroy = vi.fn()
  },
  nativeImage: {
    createEmpty: () => new FakeNativeImage(),
    createFromBitmap: (buffer: Buffer, opts: { width: number; height: number }) =>
      new FakeNativeImage({ width: opts.width, height: opts.height, bitmap: buffer })
  },
  nativeTheme: {
    shouldUseDarkColors: true,
    on: vi.fn(),
    removeListener: vi.fn()
  }
}))
vi.mock('../window/desktop-integration/appkit-scene-mutation', () => ({
  deferAppKitSceneMutation: (fn: () => void) => fn()
}))
vi.mock('../window/desktop-integration/app-icon', () => ({ createAppIconImage: vi.fn() }))
vi.mock('../i18n/main-i18n', () => ({ translateMain: (_key: string, text: string) => text }))
vi.mock('../menu/app-menu-quit-item', () => ({
  quitAndStopAllSessionsMenuText: () => ({ label: 'Quit Completely' })
}))
vi.mock('./mac-menu-bar-host', () => ({
  awaitMacIconShown: vi.fn(),
  inProcessMenuBarHost: () => 'in-process',
  launchMacMenuBarHost: () => 'in-process',
  markMacIconShown: vi.fn(),
  markMacMenuBarHelperUnavailable: vi.fn(),
  reportMenuBarHost: vi.fn()
}))

function decodeFilterZeroRgbaPng(filePath: string): BitmapRep {
  const bytes = readFileSync(filePath)
  let offset = 8
  let width = 0
  let height = 0
  const idat: Buffer[] = []
  while (offset < bytes.length) {
    const length = bytes.readUInt32BE(offset)
    const type = bytes.toString('latin1', offset + 4, offset + 8)
    const data = bytes.subarray(offset + 8, offset + 8 + length)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      if (data[8] !== 8 || data[9] !== 6 || data[12] !== 0) {
        throw new Error(`Expected 8-bit non-interlaced RGBA PNG: ${filePath}`)
      }
    } else if (type === 'IDAT') {
      idat.push(data)
    }
    offset += 12 + length
  }
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * 4
  const bitmap = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y++) {
    if (raw[y * (stride + 1)] !== 0) {
      throw new Error(`Unexpected PNG row filter in ${filePath}`)
    }
    raw.copy(bitmap, y * stride, y * (stride + 1) + 1, (y + 1) * (stride + 1))
  }
  return { width, height, bitmap }
}

const originalPlatform = process.platform
beforeAll(() => Object.defineProperty(process, 'platform', { value: 'darwin' }))
afterAll(() => Object.defineProperty(process, 'platform', { value: originalPlatform }))

afterEach(async () => {
  const { destroySystemTray } = await import('./system-tray')
  await destroySystemTray()
  trayState.createdImages.length = 0
  trayState.lastImage = null
  trayState.lastTooltip = ''
})

it('builds 22x22 @1x and 44x44 @2x pure-black template sand dune representations matching static tray PNGs', async () => {
  const { createMacMenuBarImage } = await import('./mac-menu-bar-image')
  const image = createMacMenuBarImage()
  expect(image).not.toBeNull()
  if (!image) {
    return
  }

  expect(image.isEmpty()).toBe(false)
  expect(image.isTemplateImage()).toBe(true)
  expect(image.getSize()).toEqual({ width: 22, height: 22 })
  expect(image.getScaleFactors()).toEqual([1, 2])

  const bitmap1x = image.toBitmap({ scaleFactor: 1 })
  const bitmap2x = image.toBitmap({ scaleFactor: 2 })
  expect(bitmap1x.length).toBe(22 * 22 * 4)
  expect(bitmap2x.length).toBe(44 * 44 * 4)

  for (const bitmap of [bitmap1x, bitmap2x]) {
    for (let i = 0; i < bitmap.length; i += 4) {
      expect(bitmap[i]).toBe(0)
      expect(bitmap[i + 1]).toBe(0)
      expect(bitmap[i + 2]).toBe(0)
    }
  }

  // Sky corners stay clear, sunlit razor crest is crisp, and wind-blown summit plume carries airborne grains.
  expect(bitmap2x[(0 * 44 + 0) * 4 + 3]).toBe(0)
  expect(bitmap2x[(0 * 44 + 43) * 4 + 3]).toBe(0)
  expect(bitmap2x[(22 * 44 + 21) * 4 + 3]).toBeGreaterThanOrEqual(235)
  expect(bitmap1x[(11 * 22 + 10) * 4 + 3]).toBeGreaterThanOrEqual(235)

  let plumeGrains = 0
  for (let y = 10; y <= 17; y++) {
    for (let x = 25; x <= 36; x++) {
      if (bitmap2x[(y * 44 + x) * 4 + 3] > 150) {
        plumeGrains++
      }
    }
  }
  expect(plumeGrains).toBeGreaterThanOrEqual(3)

  const png1x = decodeFilterZeroRgbaPng(resolve('resources/tray/knotport-menu-barTemplate.png'))
  const png2x = decodeFilterZeroRgbaPng(resolve('resources/tray/knotport-menu-barTemplate@2x.png'))
  expect({ width: png1x.width, height: png1x.height }).toEqual({ width: 22, height: 22 })
  expect({ width: png2x.width, height: png2x.height }).toEqual({ width: 44, height: 44 })
  expect(png1x.bitmap.equals(bitmap1x)).toBe(true)
  expect(png2x.bitmap.equals(bitmap2x)).toBe(true)
})

it('uses the clean sand dune template icon in macOS dev mode without stamping the old [DEV] block', async () => {
  const { createSystemTray, destroySystemTray } = await import('./system-tray')

  createSystemTray({
    appIcon: null,
    isDevInstance: false,
    devInstanceLabel: null,
    onOpen: vi.fn(),
    onOpenSettings: vi.fn(),
    onCheckForUpdates: vi.fn(),
    onQuit: vi.fn(),
    installId: 'install-prod'
  })
  const prodImage = trayState.lastImage
  expect(prodImage).not.toBeNull()
  const prod1x = prodImage?.toBitmap({ scaleFactor: 1 }) ?? Buffer.alloc(0)
  const prod2x = prodImage?.toBitmap({ scaleFactor: 2 }) ?? Buffer.alloc(0)
  await destroySystemTray()

  createSystemTray({
    appIcon: null,
    isDevInstance: true,
    devInstanceLabel: 'sand-dune',
    onOpen: vi.fn(),
    onOpenSettings: vi.fn(),
    onCheckForUpdates: vi.fn(),
    onQuit: vi.fn(),
    installId: 'install-dev'
  })
  const devImage = trayState.lastImage
  expect(devImage).not.toBeNull()
  expect(devImage?.isTemplateImage()).toBe(true)
  expect(devImage?.getScaleFactors()).toEqual([1, 2])
  expect(trayState.lastTooltip).toBe('Knotport DEV (sand-dune)')

  const dev1x = devImage?.toBitmap({ scaleFactor: 1 }) ?? Buffer.alloc(0)
  const dev2x = devImage?.toBitmap({ scaleFactor: 2 }) ?? Buffer.alloc(0)
  // Old stampTrayDevBadge wrote opaque '#' pixels at (0, 3) @1x and (0, 6) @2x; both stay clear sky now.
  expect(dev1x[(3 * 22 + 0) * 4 + 3]).toBe(0)
  expect(dev2x[(6 * 44 + 0) * 4 + 3]).toBe(0)
  expect(dev1x.equals(prod1x)).toBe(true)
  expect(dev2x.equals(prod2x)).toBe(true)
})

it('keeps absolute message totals across repeated attention and reveal', async () => {
  const { createSystemTray, setTrayAttention, setTrayUnreadCount, destroySystemTray } =
    await import('./system-tray')
  setTrayUnreadCount(6)
  createSystemTray({
    appIcon: null,
    isDevInstance: false,
    devInstanceLabel: null,
    onOpen: vi.fn(),
    onOpenSettings: vi.fn(),
    onCheckForUpdates: vi.fn(),
    onQuit: vi.fn(),
    installId: 'install-prod'
  })
  try {
    const icon = trayState.lastImage
    expect(icon?.isTemplateImage()).toBe(true)
    expect(trayState.title).toBe('6')
    setTrayAttention(true)
    setTrayAttention(true)
    setTrayUnreadCount(6)
    setTrayAttention(false)
    expect(trayState.title).toBe('6')
    setTrayUnreadCount(100)
    expect(trayState.title).toBe('99+')
    expect(trayState.lastTooltip).toContain('(100)')
    expect(trayState.lastImage).toBe(icon)
    setTrayUnreadCount(0)
    expect(trayState.title).toBe('')
    expect(trayState.lastTooltip).toBe('Knotport')
  } finally {
    setTrayUnreadCount(0)
    setTrayAttention(false)
    await destroySystemTray()
  }
})
