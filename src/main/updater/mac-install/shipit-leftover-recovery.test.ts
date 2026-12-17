import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  prepareShipItStaging,
  shipItInstallLockPath,
  shipItStagingOwnersDir,
  type ShipItStagingDeps
} from './shipit-leftover-recovery'

vi.mock('../updater-lifecycle-diagnostics', () => ({ recordUpdaterLifecycle: vi.fn() }))

let root: string
let deps: ShipItStagingDeps
let owners: string
const bundleId = 'test.fixture'
const shipIt = '/Fixture App.app/Contents/Frameworks/Squirrel.framework'

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'shipit-recovery-'))
  deps = {
    bundleId,
    cacheDir: join(root, 'cache'),
    coordinationDir: join(root, 'coordination'),
    pid: 100,
    isProcessAlive: (pid) => pid === 200,
    listProcesses: async () => ''
  }
  owners = shipItStagingOwnersDir(deps.coordinationDir)
  await mkdir(owners, { recursive: true })
  await mkdir(join(deps.cacheDir, 'update.xyz123'), { recursive: true })
  await writeFile(join(deps.cacheDir, 'update.xyz123', 'archive.zip'), 'archive')
  await writeFile(join(deps.cacheDir, 'ShipItState.plist'), 'state')
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

async function expectPreserved(): Promise<void> {
  expect(await readFile(join(deps.cacheDir, 'ShipItState.plist'), 'utf8')).toBe('state')
  expect(await readFile(join(deps.cacheDir, 'update.xyz123', 'archive.zip'), 'utf8')).toBe(
    'archive'
  )
  expect(await readdir(owners)).toContain(String(deps.pid))
}

it('reclaims a dead lock and removes only orphaned ShipIt state for this bundle', async () => {
  await writeFile(shipItInstallLockPath(deps.coordinationDir), JSON.stringify({ pid: 300 }))
  await writeFile(join(owners, '300'), '')
  await writeFile(join(deps.cacheDir, 'update.keep.log'), '')
  deps.listProcesses = async () => `${shipIt}/Resources/ShipIt other.app.ShipIt`
  expect(await prepareShipItStaging(deps)).toEqual({
    kind: 'recovered',
    removed: ['ShipItState.plist', 'update.xyz123']
  })
  expect(await readdir(deps.cacheDir)).toEqual(['update.keep.log'])
  expect(await readdir(owners)).toEqual(['100'])
})

it.each([
  [null, 'installer-unknown'],
  [`${shipIt}/Resources/ShipIt ${bundleId}.ShipIt`, 'installer-running'],
  [`${shipIt}/Versions/A/Resources/ShipIt ${bundleId}.ShipIt`, 'installer-running']
])('preserves staging when the process list is %s', async (listing, reason) => {
  deps.listProcesses = async () => listing
  expect(await prepareShipItStaging(deps)).toEqual({ kind: 'skipped', reason })
  await expectPreserved()
})

it.each(['', JSON.stringify({ pid: 200 })])(
  'respects an existing install lock %s',
  async (lock) => {
    await writeFile(shipItInstallLockPath(deps.coordinationDir), lock)
    expect(await prepareShipItStaging(deps)).toEqual({ kind: 'skipped', reason: 'locked' })
    await expectPreserved()
  }
)

it('leaves a live staging owner alone before ShipIt has launched', async () => {
  await writeFile(join(owners, '200'), '')
  expect(await prepareShipItStaging(deps)).toEqual({ kind: 'skipped', reason: 'owner-live' })
  await expectPreserved()
})

it('rechecks staging owners after listing processes', async () => {
  deps.listProcesses = async () => {
    await writeFile(join(owners, '200'), '')
    return ''
  }
  expect(await prepareShipItStaging(deps)).toEqual({ kind: 'skipped', reason: 'owner-live' })
  await expectPreserved()
})
