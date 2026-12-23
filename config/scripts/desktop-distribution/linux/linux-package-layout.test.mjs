import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { generateLinuxAppIcons } from '../../../../resources/icon-source/generate-linux-app-icons.mjs'
import { NODE_RUNTIME_PIN } from '../../../../src/shared/node-runtime/node-runtime-pin.ts'
import appImageContract from '../appimage/static-appimage-package-contract.cjs'
import { linuxFormatArguments, packageLinuxFormats } from './package-linux-formats.mjs'
import binaries from './linux-package-binaries.cjs'
import layout from './linux-package-layout.cjs'
import { linuxAppPackageJson } from './stage-linux-package-inputs.mjs'

const root = join(import.meta.dirname, '../../../..')
const read = (path) => readFileSync(join(root, path), 'utf8')
let directory

beforeEach(() => {
  directory = realpathSync(mkdtempSync(join(tmpdir(), 'knotport-linux-package-')))
})

afterEach(() => {
  rmSync(directory, { recursive: true, force: true })
})

it('unpacks the same runtime files from app.asar as the macOS app', () => {
  const list = /const unpackedRuntime = (\[[^]*?\n\])/.exec(
    read('config/electron-builder.unsigned.config.cjs')
  )[1]
  const macRuntime = [...list.matchAll(/'([^']+)'/g)].map((match) => match[1])
  expect(layout.LINUX_ASAR_UNPACK).toEqual(macRuntime)
})

it('builds in a container with the toolchain versions the repository pins', () => {
  const dockerfile = read('config/docker/linux-desktop-build/Dockerfile')
  const pnpm = JSON.parse(read('package.json')).packageManager.split('+')[0]
  expect(dockerfile).toContain('FROM ubuntu:20.04')
  expect(dockerfile).toContain(NODE_RUNTIME_PIN.version)
  expect(dockerfile).toContain(pnpm.replace('pnpm@', ''))
})

it('ships a package.json without scripts or dependencies and names the desktop entry', () => {
  const shipped = linuxAppPackageJson(JSON.parse(read('package.json')))
  expect(shipped).toMatchObject({ name: 'knotport', desktopName: 'knotport-ide.desktop' })
  expect(Object.keys(shipped)).not.toContain('scripts')
  expect(Object.keys(shipped)).not.toContain('dependencies')
})

it('lists x64 ELF files and refuses other platforms, whatever the file is called', () => {
  const elf = Buffer.alloc(64)
  elf.write('\x7fELF\x02\x01', 'latin1')
  elf.writeUInt16LE(0x3e, 18)
  mkdirSync(join(directory, 'lib'))
  writeFileSync(join(directory, 'lib/addon.node'), elf)
  writeFileSync(join(directory, 'readme'), 'text')
  expect(binaries.assertOnlyLinuxX64Binaries(directory)).toEqual([
    join(directory, 'lib/addon.node')
  ])

  const arm = Buffer.from(elf)
  arm.writeUInt16LE(0xb7, 18)
  writeFileSync(join(directory, 'arm'), arm)
  writeFileSync(join(directory, 'mac'), Buffer.from('cffaedfe00000000', 'hex'))
  writeFileSync(join(directory, 'win'), 'MZ')
  expect(() => binaries.assertOnlyLinuxX64Binaries(directory)).toThrow(
    /arm is a non-x64 ELF\n.*mac is a macOS binary\n.*win is a Windows binary/
  )
})

it('draws every icon size without macOS tools', () => {
  generateLinuxAppIcons(directory)
  for (const size of [16, 48, 256, 512]) {
    const png = readFileSync(join(directory, `${size}x${size}.png`))
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([size, size])
  }
})

it('packages the AppImage and deb from copies that differ only in their format marker', async () => {
  const prepared = join(directory, 'prepared')
  mkdirSync(join(prepared, 'resources'), { recursive: true })
  writeFileSync(join(prepared, 'resources/package-type'), 'AppImage')
  const names = { AppImage: 'Knotport-1.2.3-x64.AppImage', deb: 'Knotport-1.2.3-amd64.deb' }
  const files = await packageLinuxFormats({
    preparedDirectory: prepared,
    outputDirectory: join(directory, 'dist'),
    prepareTools: async () => ({}),
    runBuilder: async (args) => {
      const format = args[args.indexOf('--linux') + 1]
      const app = args[args.indexOf('--prepackaged') + 1]
      const output = args.at(-1)
      mkdirSync(output, { recursive: true })
      cpSync(join(app, 'resources/package-type'), join(output, names[format]))
    }
  })
  expect(files.map((file) => readFileSync(file, 'utf8'))).toEqual(['AppImage', 'deb'])
  expect(() => linuxFormatArguments({ format: 'rpm' })).toThrow(/Unsupported Linux package format/)
})

it('checks the AppImage by its released name', () => {
  const check = (name) => () =>
    appImageContract.verifyStaticAppImagePackage(join(directory, name), 'x64')
  expect(check('Knotport-1.2.3-arm64.AppImage')).toThrow(/targets arm64/)
  expect(check('Knotport-x64.AppImage')).toThrow(/unsupported artifact name/)
  expect(check('Knotport-1.2.3-x64.AppImage')).toThrow(/ENOENT/)
})

it.skipIf(process.platform !== 'linux')('starts the packaged CLI through its symlink', () => {
  const bin = join(directory, 'app/resources/bin')
  const cli = join(directory, 'app/resources/app.asar.unpacked/out/cli')
  mkdirSync(bin, { recursive: true })
  mkdirSync(cli, { recursive: true })
  cpSync(join(root, 'resources/linux/bin/knotport-ide'), join(bin, 'knotport-ide'))
  const link = join(directory, 'knotport')
  symlinkSync(join(bin, 'knotport-ide'), link)
  const run = () =>
    execFileSync(link, ['status', '--json'], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, NODE_OPTIONS: '--no-warnings' },
      stdio: 'pipe'
    })
  expect(run).toThrow(/Reinstall Knotport/)

  writeFileSync(join(cli, 'index.js'), '')
  const electron = join(directory, 'app/knotport-ide')
  writeFileSync(
    electron,
    '#!/bin/sh\necho "$ELECTRON_RUN_AS_NODE|${NODE_OPTIONS-unset}|$KNOTPORT_NODE_OPTIONS|$*"\n'
  )
  chmodSync(electron, 0o755)
  expect(run().trim()).toBe(`1|unset|--no-warnings|${join(cli, 'index.js')} status --json`)
})
