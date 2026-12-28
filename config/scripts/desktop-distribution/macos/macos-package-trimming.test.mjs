import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import uiLanguageLabels from '../../../../src/shared/i18n/locales/ui-language-labels.json'
import { buildRecipe } from './contributor-unsigned.mjs'

const require = createRequire(import.meta.url)
const {
  CHROMIUM_LOCALES_BY_UI_LANGUAGE,
  macElectronLanguages,
  verifyTrimmedMacPackage
} = require('./macos-package-trimming.cjs')

const root = join(import.meta.dirname, '../../../..')
const ICON = 'resources/build/icon.icns'
let scratch

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'knotport-mac-trimming-')))
})

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true })
})

function write(path, contents = '') {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, contents)
}

/** The real packaging config, reading staged inputs from a scratch project. */
function loadUnsignedConfig(arch = 'arm64') {
  const project = join(scratch, `project-${arch}`)
  const name = 'electron-builder.unsigned.config.cjs'
  mkdirSync(join(project, 'config'), { recursive: true })
  copyFileSync(join(root, 'config', name), join(project, 'config', name))
  symlinkSync(
    join(root, 'config/scripts'),
    join(project, 'config/scripts'),
    process.platform === 'win32' ? 'junction' : 'dir'
  )
  const tones = require('./unsigned-notification-tones.cjs')
  const { required } = buildRecipe('darwin', arch)
  const rows = (inputs) =>
    inputs.map(({ file }) => ({ file, sha256: tones[file] ?? '0'.repeat(64) }))
  write(
    join(project, 'out/unsigned-package-inputs/inputs.json'),
    JSON.stringify({
      platform: 'darwin',
      arch,
      app: rows([...required.app, { file: 'out/mobile-web/index.html' }]),
      resources: rows(required.resources),
      macos: rows(required.macos)
    })
  )
  return { project, config: require(join(project, 'config', name)) }
}

describe('macOS packaging config', () => {
  it('keeps the Chromium locales of every Knotport UI language and no others', () => {
    const uiLanguages = Object.keys(uiLanguageLabels.nativeNames).filter((id) => id !== 'system')
    expect(Object.keys(CHROMIUM_LOCALES_BY_UI_LANGUAGE).sort()).toEqual(uiLanguages.sort())
    expect(macElectronLanguages).toHaveLength(56)
    expect(macElectronLanguages).toEqual(
      expect.arrayContaining(['en', 'en_GB', 'zh_CN', 'zh_TW', 'es_419', 'pt_BR', 'pt_PT_NEUTER'])
    )
    expect(macElectronLanguages.filter((language) => /^(it|nl|pl|vi)(_|$)/.test(language))).toEqual(
      []
    )
  })

  it('stages the icon for the builder but leaves it out of the app archive', () => {
    const { project, config } = loadUnsignedConfig()
    expect(config.mac.icon).toBe(join(project, 'out/unsigned-package-inputs/app', ICON))
    expect(config.files).not.toContain(ICON)
    expect(config.files).toEqual(
      expect.arrayContaining(['out/main/index.js', 'resources/notification-sounds/ding.mp3'])
    )
  })

  it('still unpacks the phone page the desktop serves', () => {
    const { config } = loadUnsignedConfig()
    expect(config.files).toContain('out/mobile-web/index.html')
    expect(config.asarUnpack).toContain('out/mobile-web/**')
  })

  it('gives the public release the same languages, files and icon', () => {
    const { config } = loadUnsignedConfig()
    const stagedPath = require.resolve('../../../electron-builder.unsigned.config.cjs')
    const publicPath = require.resolve('../../../electron-builder.public-mac.config.cjs')
    require.cache[stagedPath] = { exports: config }
    try {
      const release = require(publicPath)
      // The builder reads the mac section first, so a list there would replace this one.
      expect(release.mac.electronLanguages ?? release.electronLanguages).toEqual(
        macElectronLanguages
      )
      expect(release.files).toEqual(config.files)
      expect(release.mac.icon).toBe(config.mac.icon)
    } finally {
      delete require.cache[publicPath]
      delete require.cache[stagedPath]
    }
  })

  it.each(['arm64', 'x64'])('builds the %s helpers for that architecture alone', (arch) => {
    const builds = buildRecipe('darwin', arch).commands.filter((command) =>
      /^build:.*-macos$/.test(command[2])
    )
    expect(builds.map((command) => command[2]).sort()).toEqual([
      'build:keyboard-layout-macos',
      'build:menu-bar-macos',
      'build:notification-status-macos',
      'build:process-footprint-macos',
      'build:socket-owner-macos',
      'build:speech-recognition-macos'
    ])
    expect(builds.every((command) => command.at(-1) === '--single-arch')).toBe(true)
  })
})

describe.skipIf(process.platform !== 'darwin')('verifyTrimmedMacPackage', () => {
  const HELPER = 'knotport-socket-owner'
  const CPU = {
    arm64: { type: 0x0100000c, subtype: 0 },
    x86_64: { type: 0x01000007, subtype: 3 }
  }
  let app
  let framework
  const verify = () => verifyTrimmedMacPackage(app, { arch: 'arm64', helpers: [HELPER] })

  /** A Mach-O of bare headers, one per slice: enough for lipo to name the architectures. */
  function writeExecutable(path, ...archs) {
    const slices = archs.map((arch) => {
      const header = Buffer.alloc(32)
      header.writeUInt32LE(0xfeedfacf)
      header.writeUInt32LE(CPU[arch].type, 4)
      header.writeUInt32LE(CPU[arch].subtype, 8)
      header.writeUInt32LE(2, 12)
      return header
    })
    const align = 14
    const fat = Buffer.alloc(8 + 20 * archs.length)
    fat.writeUInt32BE(0xcafebabe)
    fat.writeUInt32BE(archs.length, 4)
    const parts = [fat]
    for (const [index, arch] of archs.entries()) {
      const offset = (index + 1) << align
      const { type, subtype } = CPU[arch]
      for (const [field, value] of [type, subtype, offset, slices[index].length, align].entries()) {
        fat.writeUInt32BE(value, 8 + 20 * index + 4 * field)
      }
      parts.push(Buffer.alloc(offset - Buffer.concat(parts).length), slices[index])
    }
    write(path, archs.length === 1 ? slices[0] : Buffer.concat(parts))
  }

  beforeEach(() => {
    app = join(scratch, 'Knotport.app')
    const versioned = join(app, 'Contents/Frameworks/Electron Framework.framework/Versions/A')
    framework = join(versioned, 'Resources')
    for (const language of macElectronLanguages) {
      write(join(framework, `${language}.lproj/locale.pak`))
    }
    write(join(framework, 'icudtl.dat'))
    symlinkSync('Versions/A/Resources', join(versioned, '../../Resources'))
    mkdirSync(join(app, 'Contents/Resources/en.lproj'), { recursive: true })
    write(join(app, 'Contents/Resources/icon.icns'))
  })

  it('accepts one icon, the supported locales and single-architecture helpers', () => {
    writeExecutable(join(app, 'Contents/MacOS', HELPER), 'arm64')
    expect(verify).not.toThrow()
  })

  it('names a locale the builder left behind', () => {
    mkdirSync(join(app, 'Contents/Resources/it.lproj'))
    expect(verify).toThrow(/unsupported locales left in .*Contents\/Resources: it\.lproj/)
  })

  it.each(['zh_TW.lproj/locale.pak', 'icudtl.dat'])('requires %s', (file) => {
    rmSync(join(framework, file))
    expect(verify).toThrow(`missing from`)
    expect(verify).toThrow(file)
  })

  it('requires the app icon and refuses a second copy of it', () => {
    write(join(app, 'Contents/Resources/app.asar.unpacked', ICON))
    expect(verify).toThrow('duplicate app icon')
    rmSync(join(app, 'Contents/Resources/icon.icns'))
    expect(verify).toThrow('missing app icon')
  })

  it('refuses a helper that still carries another architecture', () => {
    writeExecutable(join(app, 'Contents/MacOS', HELPER), 'x86_64', 'arm64')
    expect(verify).toThrow(
      /knotport-socket-owner must hold only arm64, found x86_64 arm64;.*--single-arch/
    )
  })

  it('checks the menu bar app when the package carries one', () => {
    writeExecutable(join(app, 'Contents/MacOS', HELPER), 'arm64')
    writeExecutable(
      join(app, 'Contents/Resources/Knotport Menu Bar.app/Contents/MacOS/knotport-menu-bar'),
      'x86_64',
      'arm64'
    )
    expect(verify).toThrow(/knotport-menu-bar must hold only arm64, found x86_64 arm64/)
  })
})
