import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { build } from 'vite'
import { assertReleaseBuildStamp } from './verify-release-build-stamp.cjs'

const require = createRequire(import.meta.url)
const src = join(import.meta.dirname, '../../../../src/main')
const guard = join(src, 'startup/profile-startup/release-user-data-guard.ts')
const signingTeam = join(src, 'updater/lifecycle/release-signing-team.ts')
const team = 'TEAM123456'
let app
let main

beforeEach(() => {
  app = mkdtempSync(join(tmpdir(), 'kp-build-stamp-'))
  main = join(app, 'out', 'main')
  mkdirSync(join(main, 'chunks'), { recursive: true })
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(app, { recursive: true, force: true })
})

/** Compiles the real stamps the way the desktop build does: minified, with their values defined. */
async function compile(identity, signedBy = team) {
  await build({
    configFile: false,
    logLevel: 'silent',
    define: {
      KNOTPORT_BUILD_IDENTITY: JSON.stringify(identity),
      KNOTPORT_MAC_TEAM_ID: JSON.stringify(signedBy)
    },
    build: {
      ssr: true,
      outDir: main,
      emptyOutDir: false,
      minify: true,
      rollupOptions: {
        input: { 'main-runtime': guard, 'signing-team': signingTeam },
        output: { format: 'cjs', entryFileNames: '[name].js' }
      }
    }
  })
}

it('accepts a bundle compiled for the release', async () => {
  await compile('stable')
  expect(() => assertReleaseBuildStamp(main, 'stable', team)).not.toThrow()
})

it.each([null, 'rc', 'nightly'])('rejects a bundle compiled with identity %s', async (identity) => {
  await compile(identity)
  expect(() => assertReleaseBuildStamp(main, 'stable', team)).toThrow(`found: ${identity}.`)
})

it.each([null, 'OTHERTEAM1'])('rejects a bundle whose signing team is %s', async (signedBy) => {
  await compile('stable', signedBy)
  expect(() => assertReleaseBuildStamp(main, 'stable', team)).toThrow(
    `must be stamped "${team}", found: ${signedBy}.`
  )
})

it('rejects packaging that does not say who signs it', async () => {
  await compile('stable', null)
  expect(() => assertReleaseBuildStamp(main, 'stable', undefined)).toThrow('found: null.')
})

it('rejects a bundle without a stamp, or with a stale chunk beside the release one', async () => {
  writeFileSync(join(main, 'index.js'), 'const identity = "stable"')
  expect(() => assertReleaseBuildStamp(main, 'stable', team)).toThrow('found: none.')
  await compile('stable')
  writeFileSync(join(main, 'chunks', 'old.js'), 'const stamp = `knotport-build-identity:null`')
  expect(() => assertReleaseBuildStamp(main, 'stable', team)).toThrow('found: null, stable.')
})

it('stops release packaging of an unstamped bundle even when the environment says stable', async () => {
  await compile(null)
  const { version } = require('../../../../package.json')
  writeFileSync(join(app, 'package.json'), JSON.stringify({ version }))
  vi.stubEnv('KNOTPORT_BUILD_IDENTITY', 'stable')
  const stagedPath = require.resolve('../../../electron-builder.unsigned.config.cjs')
  const configPath = require.resolve('../../../electron-builder.public-mac.config.cjs')
  const beforePack = vi.fn()
  require.cache[stagedPath] = {
    exports: { appId: 'ai.knotport.app', directories: { app }, mac: {}, beforePack }
  }
  try {
    const config = require(configPath)
    await expect(config.beforePack({ electronPlatformName: 'darwin', arch: 3 })).rejects.toThrow(
      'must be stamped "stable", found: null.'
    )
    expect(beforePack).not.toHaveBeenCalled()
  } finally {
    delete require.cache[configPath]
    delete require.cache[stagedPath]
  }
})
