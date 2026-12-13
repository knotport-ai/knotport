import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ownsKnotportdProfileDirectory } from '../../knotportd/instance-lock/knotportd-instance-lock-hold'
import { acquireMacDesktopProfileLocks } from './desktop-profile-lock-worker'
import {
  acquireDesktopProfileInstanceLock,
  macLocalRuntimeOwnerDirectory
} from './desktop-profile-instance-lock'

const entry = 'src/main/startup/profile-startup/desktop-profile-lock-worker-entry.ts'

describe.skipIf(process.platform !== 'darwin')('desktop profile lock worker', () => {
  let scratch: string
  let workerPath: string
  beforeAll(async () => {
    scratch = await mkdtemp(join(tmpdir(), 'knotport-desktop-lock-'))
    workerPath = join(scratch, 'desktop-profile-lock.cjs')
    await build({
      entryPoints: [resolve(entry)],
      outfile: workerPath,
      bundle: true,
      platform: 'node',
      format: 'cjs',
      external: ['electron']
    })
  }, 30_000)
  afterAll(async () => {
    if (scratch) {
      await rm(scratch, { recursive: true, force: true })
    }
  })

  it('admits one simultaneous launch and releases both verified records before retry', async () => {
    const appData = await mkdtemp(join(scratch, 'race-'))
    const ownerDirectory = macLocalRuntimeOwnerDirectory(appData)
    const profilePath = join(appData, 'profile')
    const request = { profilePath, ownerDirectory }
    const results = await Promise.allSettled([
      acquireMacDesktopProfileLocks(request, () => {}, workerPath),
      acquireMacDesktopProfileLocks(request, () => {}, workerPath)
    ])
    const holders = results.flatMap((result) =>
      result.status === 'fulfilled' ? [result.value] : []
    )
    try {
      expect(holders).toHaveLength(1)
      expect(ownsKnotportdProfileDirectory(profilePath)).toBe(true)
      expect(ownsKnotportdProfileDirectory(ownerDirectory)).toBe(true)
    } finally {
      await Promise.all(holders.map((release) => release()))
    }
    expect(ownsKnotportdProfileDirectory(profilePath)).toBe(false)
    expect(ownsKnotportdProfileDirectory(ownerDirectory)).toBe(false)
    const release = await acquireMacDesktopProfileLocks(request, () => {}, workerPath)
    await release()
  }, 20_000)

  it('releases a partial acquisition when another profile owns the user runtime or directory permissions fail', async () => {
    const appData = await mkdtemp(join(scratch, 'retry-'))
    const ownerDirectory = macLocalRuntimeOwnerDirectory(appData)
    const primary = { profilePath: join(appData, 'one'), ownerDirectory }
    const secondary = { profilePath: join(appData, 'two'), ownerDirectory }
    const release = await acquireMacDesktopProfileLocks(primary, () => {}, workerPath)
    try {
      expect(
        acquireDesktopProfileInstanceLock(primary.profilePath, undefined, () => {})
      ).toMatchObject({
        state: 'held'
      })
      await expect(acquireMacDesktopProfileLocks(secondary, () => {}, workerPath)).rejects.toThrow(
        /already owns/
      )
      expect(ownsKnotportdProfileDirectory(secondary.profilePath)).toBe(false)
      expect(ownsKnotportdProfileDirectory(primary.profilePath)).toBe(true)
    } finally {
      await release()
    }
    await chmod(ownerDirectory, 0o755)
    await expect(acquireMacDesktopProfileLocks(secondary, () => {}, workerPath)).rejects.toThrow(
      /not a private directory/
    )
    await chmod(ownerDirectory, 0o700)
    const releaseRetry = await acquireMacDesktopProfileLocks(secondary, () => {}, workerPath)
    await releaseRetry()
  }, 20_000)
})
