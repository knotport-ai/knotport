// The Linux packages of a release are only made from a bundle that was compiled for that release.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { build } from 'vite'
import { releaseIdentityDefines } from '../../../build-plugins/release-identity-defines'
import { assertLinuxReleaseStamp } from './build-linux-local.mjs'

const src = join(import.meta.dirname, '../../../../src/main')
let main

beforeEach(() => {
  main = mkdtempSync(join(tmpdir(), 'kp-linux-stamp-'))
})
afterEach(() => rmSync(main, { recursive: true, force: true }))

/** Compiles the real stamps as the desktop build does in this environment. */
const compile = (env) =>
  build({
    configFile: false,
    logLevel: 'silent',
    define: releaseIdentityDefines(env),
    build: {
      ssr: true,
      outDir: main,
      minify: true,
      rollupOptions: {
        input: {
          index: join(src, 'startup/profile-startup/release-user-data-guard.ts'),
          updater: join(src, 'updater/lifecycle/release-signing-team.ts')
        },
        output: { format: 'cjs', entryFileNames: '[name].js' }
      }
    }
  })

it.each(['stable', 'rc', 'nightly'])(
  'accepts a %s bundle, which names no team',
  async (identity) => {
    await compile({ KNOTPORT_BUILD_IDENTITY: identity })
    expect(() => assertLinuxReleaseStamp(main, identity)).not.toThrow()
  }
)

it.each([
  ['a local build', {}, 'must be stamped "stable", found: null.'],
  ['another channel', { KNOTPORT_BUILD_IDENTITY: 'rc' }, 'must be stamped "stable", found: rc.'],
  [
    'the Mac release',
    { KNOTPORT_BUILD_IDENTITY: 'stable', APPLE_TEAM_ID: 'TEAM123456' },
    'must be stamped "null", found: TEAM123456. Rebuild it with no APPLE_TEAM_ID before packaging'
  ]
])('refuses a bundle compiled for %s', async (_what, env, why) => {
  await compile(env)
  expect(() => assertLinuxReleaseStamp(main, 'stable')).toThrow(why)
})

it('refuses a bundle without a stamp', () => {
  expect(() => assertLinuxReleaseStamp(main, 'stable')).toThrow('found: none.')
})
