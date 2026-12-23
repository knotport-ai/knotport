#!/usr/bin/env node
// Checks finished Linux packages by extracting them: every ELF and .node against the glibc floor,
// foreign binaries, the format marker, the desktop entry and the bundled Node.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import glibcVerification from '../../native-build/linux/verify-linux-glibc-floor.cjs'
import appImageContract from '../appimage/static-appimage-package-contract.cjs'
import nativeRuntime from '../runtime-verification/packaged-native-runtime.cjs'
import binaries from './linux-package-binaries.cjs'

function run(program, args, cwd) {
  const result = spawnSync(program, args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, LC_ALL: 'C' },
    maxBuffer: 256 * 1024 * 1024
  })
  if (result.error || result.status !== 0) {
    throw new Error(`${program} failed: ${result.error?.message ?? result.stderr}`)
  }
  return result.stdout
}

function assertDesktopEntry(file, exec) {
  const lines = readFileSync(file, 'utf8').split('\n')
  for (const line of ['StartupWMClass=knotport-ide', 'MimeType=x-scheme-handler/knotport;']) {
    if (!lines.includes(line)) {
      throw new Error(`${file} is missing ${line}`)
    }
  }
  if (!lines.some((line) => line.startsWith(`Exec=${exec}`) && line.endsWith(' %U'))) {
    throw new Error(`${file} must start ${exec} with %U`)
  }
}

function extractAppImage(file, directory) {
  appImageContract.verifyStaticAppImagePackage(file, 'x64')
  run(file, ['--appimage-extract'], directory)
  const root = join(directory, 'squashfs-root')
  assertDesktopEntry(join(root, 'knotport-ide.desktop'), 'AppRun')
  return { root, app: root, hasNode: true }
}

function extractDeb(file, directory) {
  const field = (name) => run('dpkg-deb', ['--field', file, name]).trim()
  if (field('Package') !== 'knotport-ide' || field('Architecture') !== 'amd64') {
    throw new Error('The deb must be knotport-ide for amd64')
  }
  if (
    !field('Recommends')
      .split(/\s*[,|]\s*/)
      .includes('bubblewrap')
  ) {
    throw new Error('The deb must recommend bubblewrap')
  }
  run('dpkg-deb', ['--extract', file, directory])
  assertDesktopEntry(
    join(directory, 'usr/share/applications/knotport-ide.desktop'),
    '/opt/Knotport/knotport-ide'
  )
  return { root: directory, app: join(directory, 'opt/Knotport'), hasNode: false }
}

export function verifyLinuxPackages(files) {
  for (const file of files.map((path) => resolve(path))) {
    const format = extname(file).slice(1)
    const directory = mkdtempSync(join(tmpdir(), 'knotport-linux-package-'))
    try {
      const extracted = join(directory, 'contents')
      mkdirSync(extracted)
      const { root, app, hasNode } =
        format === 'AppImage' ? extractAppImage(file, extracted) : extractDeb(file, extracted)
      const resources = join(app, 'resources')
      const marker = readFileSync(join(resources, 'package-type'), 'utf8')
      if (marker !== format) {
        throw new Error(`${file} says it is a ${marker} install`)
      }
      if (existsSync(join(resources, 'node-runtime/bin/node')) !== hasNode) {
        throw new Error(`${file} must ${hasNode ? '' : 'not '}bundle the pinned Node`)
      }
      nativeRuntime.verifyPackagedNativeRuntime(resources, 'linux')
      const elfFiles = binaries.assertOnlyLinuxX64Binaries(root)
      glibcVerification.verifyLinuxGlibcFloor(root, { targetArch: 'x64', binaries: elfFiles })
      const size = (statSync(file).size / 1024 / 1024).toFixed(1)
      console.log(`[linux-package] ${file}: ${size} MiB, ${elfFiles.length} ELF files checked`)
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const files = process.argv.slice(2)
  if (files.length === 0) {
    throw new Error('Usage: verify-linux-packages.mjs <package>...')
  }
  verifyLinuxPackages(files)
}
