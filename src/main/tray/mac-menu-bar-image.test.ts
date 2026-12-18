import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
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

  resize(opts: { width: number; height: number }): FakeNativeImage {
    return new FakeNativeImage({
      width: opts.width,
      height: opts.height,
      bitmap: Buffer.alloc(opts.width * opts.height * 4)
    })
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
    appIconRequests: unknown[]
    createdImages: FakeNativeImage[]
    lastImage: FakeNativeImage | null
    lastTooltip: string
    title: string
  } => ({
    appIconRequests: [],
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
vi.mock('../window/desktop-integration/app-icon', () => ({
  createAppIconImage: (appIcon: unknown) => {
    trayState.appIconRequests.push(appIcon)
    return new FakeNativeImage({ width: 512, height: 512, bitmap: Buffer.alloc(512 * 512 * 4) })
  }
}))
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
  trayState.appIconRequests.length = 0
  trayState.createdImages.length = 0
  trayState.lastImage = null
  trayState.lastTooltip = ''
})

function inkBounds(
  bitmap: Buffer,
  size: number
): { left: number; right: number; top: number; bottom: number } {
  const bounds = { left: size, right: -1, top: size, bottom: -1 }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (bitmap[(y * size + x) * 4 + 3] > 0) {
        bounds.left = Math.min(bounds.left, x)
        bounds.right = Math.max(bounds.right, x)
        bounds.top = Math.min(bounds.top, y)
        bounds.bottom = Math.max(bounds.bottom, y)
      }
    }
  }
  return bounds
}

/** Alpha of the @2x pixel under a point given in 22pt canvas coordinates. */
function alphaAtPoint(bitmap2x: Buffer, [x, y]: readonly [number, number]): number {
  return bitmap2x[(Math.floor(y * 2) * 44 + Math.floor(x * 2)) * 4 + 3]
}

it('builds 22x22 @1x and 44x44 @2x pure-black pretzel template representations matching static tray PNGs', async () => {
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

  // Template pixels are pure black; only alpha carries the glyph, so AppKit can tint it for any menu bar.
  for (const bitmap of [bitmap1x, bitmap2x]) {
    for (let i = 0; i < bitmap.length; i += 4) {
      expect(bitmap[i]).toBe(0)
      expect(bitmap[i + 1]).toBe(0)
      expect(bitmap[i + 2]).toBe(0)
    }
  }

  // An 18x16pt glyph centred on the 22pt canvas, with a transparent margin on every side.
  expect(inkBounds(bitmap1x, 22)).toEqual({ left: 2, right: 19, top: 3, bottom: 18 })
  expect(inkBounds(bitmap2x, 44)).toEqual({ left: 4, right: 39, top: 6, bottom: 37 })

  const png1x = decodeFilterZeroRgbaPng(resolve('resources/tray/knotport-menu-barTemplate.png'))
  const png2x = decodeFilterZeroRgbaPng(resolve('resources/tray/knotport-menu-barTemplate@2x.png'))
  expect({ width: png1x.width, height: png1x.height }).toEqual({ width: 22, height: 22 })
  expect({ width: png2x.width, height: png2x.height }).toEqual({ width: 44, height: 44 })
  expect(png1x.bitmap.equals(bitmap1x)).toBe(true)
  expect(png2x.bitmap.equals(bitmap2x)).toBe(true)
})

it('draws the Dock icon pretzel knot instead of the retired sand dune triangle', async () => {
  const { createMacMenuBarImage } = await import('./mac-menu-bar-image')
  const bitmap2x = createMacMenuBarImage()?.toBitmap({ scaleFactor: 2 }) ?? Buffer.alloc(0)
  expect(bitmap2x.length).toBe(44 * 44 * 4)

  // Solid rope: the belly, both sides, both lobe tops, and each over strand where it crosses.
  const rope = [
    [11, 18],
    [3, 10.5],
    [19, 10.5],
    [6.56, 4],
    [15.44, 4],
    [11, 10.72],
    [11, 6.24]
  ] as const
  for (const point of rope) {
    expect(alphaAtPoint(bitmap2x, point), `rope at ${point.join(', ')}`).toBe(255)
  }

  // Open loops a triangle cannot have: both lobes, the twist's eye, the belly hole, and the notch between the lobes.
  const openings = [
    [6.5, 8.5],
    [15.5, 8.5],
    [11, 8.5],
    [11, 15],
    [11, 3.5]
  ] as const
  for (const point of openings) {
    expect(alphaAtPoint(bitmap2x, point), `opening at ${point.join(', ')}`).toBe(0)
  }

  // The under strand stops short on both sides of the left arm at the centre and the right strand at the notch.
  const crossingGaps = [
    [12.12, 11.56],
    [9.88, 9.88],
    [12.12, 7.08],
    [9.88, 5.4]
  ] as const
  for (const point of crossingGaps) {
    expect(alphaAtPoint(bitmap2x, point), `crossing gap at ${point.join(', ')}`).toBeLessThan(32)
  }
})

it('keeps only the pretzel template exports and no sand dune glyph code in the tray', () => {
  expect(readdirSync(resolve('resources/tray')).sort()).toEqual([
    'knotport-menu-barTemplate.png',
    'knotport-menu-barTemplate@2x.png'
  ])
  const trayDir = resolve('src/main/tray')
  const trayModules = readdirSync(trayDir).filter(
    (file) => file.endsWith('.ts') && !file.endsWith('.test.ts')
  )
  expect(trayModules).toContain('mac-menu-bar-glyph.ts')
  for (const file of trayModules) {
    expect(readFileSync(join(trayDir, file), 'utf8'), file).not.toMatch(/sand.?dune|stipple|plume/i)
  }
})

it('uses the same pretzel template in macOS dev mode without stamping the old [DEV] block', async () => {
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
    devInstanceLabel: 'pretzel',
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
  expect(trayState.lastTooltip).toBe('Knotport DEV (pretzel)')

  const dev1x = devImage?.toBitmap({ scaleFactor: 1 }) ?? Buffer.alloc(0)
  const dev2x = devImage?.toBitmap({ scaleFactor: 2 }) ?? Buffer.alloc(0)
  // Old stampTrayDevBadge wrote opaque '#' pixels at (0, 3) @1x and (0, 6) @2x; both stay transparent now.
  expect(dev1x[(3 * 22 + 0) * 4 + 3]).toBe(0)
  expect(dev2x[(6 * 44 + 0) * 4 + 3]).toBe(0)
  expect(dev1x.equals(prod1x)).toBe(true)
  expect(dev2x.equals(prod2x)).toBe(true)
})

it('builds the Windows notification-area icon from the selected pretzel app icon', async () => {
  const { createSystemTray } = await import('./system-tray')
  Object.defineProperty(process, 'platform', { value: 'win32' })
  try {
    createSystemTray({
      appIcon: 'glacier',
      isDevInstance: false,
      devInstanceLabel: null,
      onOpen: vi.fn(),
      onOpenSettings: vi.fn(),
      onCheckForUpdates: vi.fn(),
      onQuit: vi.fn(),
      installId: 'install-win'
    })
    expect(trayState.appIconRequests).toEqual(['glacier'])
    expect(trayState.lastImage?.getSize()).toEqual({ width: 16, height: 16 })
    // Windows shows the full-colour Dock pretzel, never the macOS template.
    expect(trayState.lastImage?.isTemplateImage()).toBe(false)
    expect(trayState.lastTooltip).toBe('Knotport')
  } finally {
    Object.defineProperty(process, 'platform', { value: 'darwin' })
  }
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
