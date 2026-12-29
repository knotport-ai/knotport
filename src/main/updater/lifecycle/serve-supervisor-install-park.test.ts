import type * as FsPromises from 'node:fs/promises'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  bundleCoordinationDir,
  bundleInfoPlistPath,
  parkRecordPath
} from '../../../shared/remote-runtime/serve-supervisor/serve-bundle-coordination'
import {
  commitServeSupervisorPark,
  parkServeSupervisorsForInstall,
  pendingServeSupervisorQuitCommit,
  releaseServeSupervisorPark
} from './serve-supervisor-install-park'

type Landing = {
  hold: (() => Promise<void>) | null
  phases: string[]
  /** The bundle is the last thing an install reads before it asks to write its pause. */
  onBundleRead: (() => void) | null
}

/** Runs in place of each record's last step, so a test decides when it lands. */
const landing = vi.hoisted((): Landing => ({ hold: null, phases: [], onBundleRead: null }))
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof FsPromises>()
  return {
    ...actual,
    stat: async (path: string) => {
      const stats = await actual.stat(path)
      landing.onBundleRead?.()
      return stats
    },
    rename: async (from: string, to: string) => {
      const { phase } = JSON.parse(await actual.readFile(from, 'utf8'))
      await landing.hold?.()
      await actual.rename(from, to)
      landing.phases.push(phase)
    }
  }
})

let root: string
let executable: string
let recordFile: string

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'install-park-')))
  const bundle = join(root, 'Test.app')
  executable = join(bundle, 'Contents', 'MacOS', 'Test')
  await mkdir(join(bundle, 'Contents'), { recursive: true })
  await writeFile(bundleInfoPlistPath(bundle), 'fixture')
  recordFile = parkRecordPath(bundleCoordinationDir(bundle, root))
})

afterEach(async () => {
  landing.hold = null
  landing.onBundleRead = null
  await releaseServeSupervisorPark()
  landing.phases.length = 0
  await rm(root, { recursive: true, force: true })
})

const park = () =>
  parkServeSupervisorsForInstall(executable, [], {
    macUserDataRoot: root,
    listBlockers: async () => []
  })

const readRecord = async (): Promise<{ attemptId: string; phase: string }> =>
  JSON.parse(await readFile(recordFile, 'utf8'))

/** Keeps records from landing. Resolves once the first one is about to. */
function holdLanding(): { reached: Promise<void>; letGo: () => void } {
  const reached = Promise.withResolvers<void>()
  const open = Promise.withResolvers<void>()
  landing.hold = () => {
    reached.resolve()
    return open.promise
  }
  return { reached: reached.promise, letGo: open.resolve }
}

it('pauses services for an install and lets them go when it ends', async () => {
  expect(await park()).toEqual({ kind: 'parked' })
  expect((await readRecord()).phase).toBe('park')
  await commitServeSupervisorPark(async () => [])
  expect((await readRecord()).phase).toBe('commit')
  await releaseServeSupervisorPark()
  expect((await readRecord()).phase).toBe('unpark')
})

it('pauses nothing for an install that ended before the pause was written', async () => {
  const parking = park()
  await releaseServeSupervisorPark()
  expect(await parking).toEqual({ kind: 'released' })
  await pendingServeSupervisorQuitCommit()
  expect(landing.phases).toEqual([])
})

it('lets services go when the install ends while the pause is being written', async () => {
  const { reached, letGo } = holdLanding()
  const parking = park()
  await reached
  const released = releaseServeSupervisorPark()
  letGo()
  expect(await parking).toEqual({ kind: 'released' })
  await released
  expect(landing.phases).toEqual(['park', 'unpark'])
  expect((await readRecord()).phase).toBe('unpark')
})

it('keeps the pause of a newer install whatever an abandoned one still writes', async () => {
  const { reached, letGo } = holdLanding()
  const abandoned = park()
  await reached
  void releaseServeSupervisorPark()
  const current = park()
  letGo()
  expect(await abandoned).toEqual({ kind: 'released' })
  expect(await current).toEqual({ kind: 'parked' })
  expect(landing.phases).toEqual(['park', 'unpark', 'park'])
  const { attemptId } = await readRecord()
  await commitServeSupervisorPark(async () => [])
  expect(await readRecord()).toMatchObject({ attemptId, phase: 'commit' })
})

it('never writes the pause of an install that ended while it waited for an earlier write', async () => {
  const { reached, letGo } = holdLanding()
  const first = park()
  await reached
  void releaseServeSupervisorPark()
  const bundleRead = Promise.withResolvers<void>()
  landing.onBundleRead = bundleRead.resolve
  const second = park()
  await bundleRead.promise
  await new Promise(setImmediate)
  void releaseServeSupervisorPark()
  letGo()
  expect(await first).toEqual({ kind: 'released' })
  expect(await second).toEqual({ kind: 'released' })
  await pendingServeSupervisorQuitCommit()
  expect(landing.phases).toEqual(['park', 'unpark', 'unpark'])
})

it('lets services go when the install ends while its commit is being written', async () => {
  await park()
  const { reached, letGo } = holdLanding()
  const committing = commitServeSupervisorPark(async () => [])
  await reached
  void releaseServeSupervisorPark()
  letGo()
  await committing
  // A quit waits for this before the process exits.
  await pendingServeSupervisorQuitCommit()
  expect((await readRecord()).phase).toBe('unpark')
})
