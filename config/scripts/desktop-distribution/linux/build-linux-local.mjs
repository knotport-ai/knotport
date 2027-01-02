#!/usr/bin/env node
// `pnpm run build:linux`: builds the Linux x64 AppImage and deb into dist/. Run it on the glibc
// floor with config/docker/linux-desktop-build/build-in-container.sh; a newer host fails the floor
// check unless its compilers stay below Ubuntu 20.04's symbol versions.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { assertReleaseBuildStamp } from '../../release/publication/verify-release-build-stamp.cjs'
import { LINUX_BUILDER_CONFIG, packageLinuxFormats } from './package-linux-formats.mjs'
import { stageLinuxPackageInputs } from './stage-linux-package-inputs.mjs'
import { verifyLinuxPackages } from './verify-linux-packages.mjs'

const root = resolve(import.meta.dirname, '../../../..')
const TEMPLATE_TARGET = 'linux-x64-glibc'

/** The commands that compile everything the packages carry, in order. */
export function linuxBuildCommands() {
  return [
    ['pnpm', 'run', 'prepare:contributor'],
    ['pnpm', 'run', 'build:release:javascript'],
    ['pnpm', 'run', 'build:native'],
    ['pnpm', 'run', 'rebuild:electron'],
    ['pnpm', 'run', 'build:knotportd-prebuilds'],
    ['pnpm', 'run', 'build:knotportd-template', '--targets', TEMPLATE_TARGET]
  ]
}

export function linuxDirectoryBuildCommand() {
  return [
    'pnpm',
    'exec',
    'electron-builder',
    '--config',
    LINUX_BUILDER_CONFIG,
    '--linux',
    'dir',
    '--x64',
    '--publish',
    'never'
  ]
}

export function assertLinuxBuildHost(platform = process.platform, arch = process.arch) {
  if (platform !== 'linux' || arch !== 'x64') {
    throw new Error(
      'The Linux packages need a Linux x64 host. See "Linux packages" in docs/development.md'
    )
  }
}

/** Only the Mac release is signed by an Apple team, so these packages have to be compiled without one. */
export function assertLinuxReleaseStamp(mainDirectory, identity) {
  assertReleaseBuildStamp(mainDirectory, identity, 'null')
}

export async function runLinuxBuild({ skipCompile = false } = {}) {
  assertLinuxBuildHost()
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const identity = process.env.KNOTPORT_BUILD_IDENTITY
  const run = ([program, ...args]) =>
    execFileSync(program, args, { cwd: root, env: process.env, stdio: 'inherit' })
  if (!skipCompile) {
    linuxBuildCommands().forEach(run)
  }
  if (identity) {
    assertLinuxReleaseStamp(join(root, 'out/main'), identity)
  }
  const dist = join(root, 'dist')
  const outputs = [
    'linux-unpacked',
    'linux-package-formats',
    `Knotport-${version}-x64.AppImage`,
    `Knotport-${version}-amd64.deb`
  ]
  for (const name of outputs) {
    if (existsSync(join(dist, name))) {
      rmSync(join(dist, name), { recursive: true })
    }
  }
  stageLinuxPackageInputs()
  run(linuxDirectoryBuildCommand())
  const packages = await packageLinuxFormats({
    preparedDirectory: join(dist, 'linux-unpacked'),
    outputDirectory: dist
  })
  verifyLinuxPackages(packages)
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const args = process.argv.slice(2)
  if (args.some((arg) => arg !== '--skip-compile')) {
    throw new Error('Usage: pnpm run build:linux [--skip-compile]')
  }
  await runLinuxBuild({ skipCompile: args.includes('--skip-compile') })
}
