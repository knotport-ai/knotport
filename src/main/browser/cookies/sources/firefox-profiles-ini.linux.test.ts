import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { selectBrowserProfile } from './browser-cookie-detection'
import { detectFirefox, discoverFirefoxProfiles } from './browser-cookie-source-profiles'

let sandbox: string

function createProfileDir(folder: string): string {
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'cookies.sqlite'), '')
  return folder
}

function writeIni(iniDir: string, content: string): void {
  mkdirSync(iniDir, { recursive: true })
  writeFileSync(join(iniDir, 'profiles.ini'), content)
}

beforeEach(() => {
  sandbox = realpathSync.native(mkdtempSync(join(tmpdir(), 'knotport-firefox-ini-')))
  vi.stubEnv('HOME', sandbox)
})

afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(sandbox, { recursive: true, force: true })
})

it.runIf(process.platform === 'linux')(
  'discovers Snap and Flatpak Firefox profiles and deduplicates cross-install symlink aliases on Linux',
  async () => {
    const snapRoot = join(sandbox, 'snap', 'firefox', 'common', '.mozilla', 'firefox')
    const snapProfile = createProfileDir(join(snapRoot, 'snap1234.default-release'))
    const snapCustom = createProfileDir(join(sandbox, 'snap-custom'))
    writeIni(snapRoot, `[Profile0]\nName=SnapCustom\nIsRelative=0\nPath=${snapCustom}\n`)

    // Native profiles.ini aliasing a Snap profile must not duplicate that physical folder.
    const snapAlias = join(sandbox, 'snap-profile-alias')
    symlinkSync(snapProfile, snapAlias, 'dir')
    writeIni(
      join(sandbox, '.mozilla', 'firefox'),
      `[Profile0]\nName=SnapAlias\nIsRelative=0\nPath=${snapAlias}\n`
    )

    const flatpakRoot = join(sandbox, '.var', 'app', 'org.mozilla.firefox', '.mozilla', 'firefox')
    const flatpakProfile = createProfileDir(join(flatpakRoot, 'flat5678.work'))

    const profiles = await discoverFirefoxProfiles()
    expect(profiles.map((profile) => profile.name)).toEqual([
      'default-release',
      'work',
      'SnapCustom'
    ])

    const detected = await detectFirefox()
    expect(detected?.cookiesPath).toBe(join(snapProfile, 'cookies.sqlite'))
    expect(
      detected ? (await selectBrowserProfile(detected, profiles[1].directory))?.cookiesPath : null
    ).toBe(join(flatpakProfile, 'cookies.sqlite'))
    expect(
      detected ? (await selectBrowserProfile(detected, profiles[2].directory))?.cookiesPath : null
    ).toBe(join(snapCustom, 'cookies.sqlite'))
  }
)
