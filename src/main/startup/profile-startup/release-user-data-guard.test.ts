import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  ALLOW_RELEASE_USER_DATA_ENV,
  keepOutOfReleaseUserData,
  pinReleaseKeychainName
} from './release-user-data-guard'

let appData: string

beforeEach(() => {
  appData = realpathSync(mkdtempSync(join(tmpdir(), 'kp-release-guard-')))
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(appData, { recursive: true, force: true })
})

function fakeApp(options: { isPackaged: boolean; userData?: string; name?: string }) {
  let userData = options.userData ?? join(appData, 'knotport')
  let name = options.name ?? 'knotport'
  return {
    isPackaged: options.isPackaged,
    getName: () => name,
    setName: (next: string) => {
      name = next
    },
    getPath: (key: 'appData' | 'userData') => (key === 'appData' ? appData : userData),
    setPath: (_key: 'userData', next: string) => {
      userData = next
    }
  }
}

function resolved(
  app: ReturnType<typeof fakeApp>,
  buildIdentity: string | null = null,
  env: NodeJS.ProcessEnv = {},
  platform: NodeJS.Platform = 'darwin'
): string {
  keepOutOfReleaseUserData(app, { env, platform, buildIdentity })
  return app.getPath('userData')
}

it.each(['darwin', 'linux', 'win32'] as const)(
  'moves an unpackaged run out of the release folder on %s',
  (platform) => {
    expect(resolved(fakeApp({ isPackaged: false }), null, {}, platform)).toBe(
      join(appData, 'knotport-dev')
    )
  }
)

it('moves an unpackaged run even when its build is stamped or the folder is spelled differently', () => {
  expect(resolved(fakeApp({ isPackaged: false }), 'stable')).toBe(join(appData, 'knotport-dev'))
  const recased = fakeApp({ isPackaged: false, userData: join(appData, 'Knotport') })
  expect(resolved(recased)).toBe(join(appData, 'knotport-dev'))
})

it('sees through a link to the release folder', () => {
  mkdirSync(join(appData, 'knotport'))
  symlinkSync(join(appData, 'knotport'), join(appData, 'alias'), 'junction')
  const linked = fakeApp({ isPackaged: false, userData: join(appData, 'alias') })
  expect(resolved(linked)).toBe(join(appData, 'knotport-dev'))
})

it('keeps a separate profile, and the release folder when a developer opts in', () => {
  const custom = join(appData, 'repro-profile')
  expect(resolved(fakeApp({ isPackaged: false, userData: custom }))).toBe(custom)
  expect(
    resolved(fakeApp({ isPackaged: false }), null, { [ALLOW_RELEASE_USER_DATA_ENV]: '1' })
  ).toBe(join(appData, 'knotport'))
})

it('isolates an unstamped macOS package but never moves a release', () => {
  expect(resolved(fakeApp({ isPackaged: true }))).toBe(join(appData, 'knotport-local'))
  for (const identity of ['stable', 'rc', 'nightly']) {
    expect(resolved(fakeApp({ isPackaged: true }), identity)).toBe(join(appData, 'knotport'))
  }
  // Packages for other systems are not stamped consistently, and their storage ignores signatures.
  expect(resolved(fakeApp({ isPackaged: true }), null, {}, 'linux')).toBe(join(appData, 'knotport'))
})

it('gives every packaged macOS release the same Keychain item name', () => {
  const nameAfterPin = (name: string, isPackaged = true, platform: NodeJS.Platform = 'darwin') => {
    const app = fakeApp({ isPackaged, name })
    pinReleaseKeychainName(app, platform)
    return app.getName()
  }
  expect(nameAfterPin('knotport')).toBe('knotport')
  expect(nameAfterPin('Knotport')).toBe('knotport')
  // Forks, previews and dev runs keep the name their own secrets are sealed under.
  expect(nameAfterPin('Knotport Review Preview')).toBe('Knotport Review Preview')
  expect(nameAfterPin('Knotport', false)).toBe('Knotport')
  expect(nameAfterPin('Knotport', true, 'linux')).toBe('Knotport')
})
