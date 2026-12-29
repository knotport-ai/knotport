import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { recordPublicInstallHandoff, settlePublicInstallHandoff } from './public-install-record'

const { running, recordUpdaterLifecycle } = vi.hoisted(() => ({
  running: { version: '0.1.12', userData: '' },
  recordUpdaterLifecycle: vi.fn()
}))
vi.mock('electron', () => ({ app: { getVersion: () => running.version } }))
vi.mock('../../persistence/loading-store/user-data-path', () => ({
  getCanonicalUserDataPath: () => running.userData
}))
vi.mock('../updater-lifecycle-diagnostics', () => ({ recordUpdaterLifecycle }))

const recordFile = (): string => join(running.userData, 'public-update-install.json')

beforeEach(() => {
  running.version = '0.1.12'
  running.userData = mkdtempSync(join(tmpdir(), 'knotport-install-record-'))
})

afterEach(() => {
  rmSync(running.userData, { recursive: true, force: true })
  vi.clearAllMocks()
})

describe('the update handoff record', () => {
  it.each([
    ['0.1.13', 'public_install_verified', 'info'],
    ['0.1.14', 'public_install_superseded', 'info'],
    ['0.1.12', 'public_install_not_applied', 'warn']
  ] as const)('reports a handoff by the version that runs next: %s', async (next, event, level) => {
    await recordPublicInstallHandoff('0.1.13')
    running.version = next
    await settlePublicInstallHandoff()
    expect(recordUpdaterLifecycle).toHaveBeenCalledExactlyOnceWith(
      event,
      { fromVersion: '0.1.12', targetVersion: '0.1.13', runningVersion: next },
      { level }
    )
    expect(existsSync(recordFile())).toBe(false)
    await settlePublicInstallHandoff()
    expect(recordUpdaterLifecycle).toHaveBeenCalledTimes(1)
  })

  it('reports nothing for an update that was never handed over', async () => {
    const drop = await recordPublicInstallHandoff('0.1.13')
    await drop()
    expect(existsSync(recordFile())).toBe(false)
    await settlePublicInstallHandoff()
    expect(recordUpdaterLifecycle).not.toHaveBeenCalled()
  })

  it('keeps the record of a newer install when an abandoned one drops its own', async () => {
    // Neither write has reached the disk when the second install starts.
    const [dropFirst, dropSecond] = await Promise.all([
      recordPublicInstallHandoff('0.1.13'),
      recordPublicInstallHandoff('0.1.14')
    ])
    await dropFirst()
    expect(JSON.parse(readFileSync(recordFile(), 'utf8'))).toEqual({
      fromVersion: '0.1.12',
      targetVersion: '0.1.14'
    })
    await dropSecond()
    expect(existsSync(recordFile())).toBe(false)
  })

  it.each(['', 'not json', '{}', '{"fromVersion":"a","targetVersion":1}'])(
    'drops an unreadable record: %j',
    async (text) => {
      writeFileSync(recordFile(), text)
      await settlePublicInstallHandoff()
      expect(recordUpdaterLifecycle).not.toHaveBeenCalled()
      expect(existsSync(recordFile())).toBe(false)
    }
  )

  it.each(['', 'latest', '0.1', '0.1.13.0', 'v0.1.13', ' 0.1.13', '0.1.013', '0.1.13-'])(
    'never reports a version it cannot compare as installed: %j',
    async (malformed) => {
      for (const record of [
        { fromVersion: '0.1.12', targetVersion: malformed },
        { fromVersion: malformed, targetVersion: '0.1.12' }
      ]) {
        writeFileSync(recordFile(), JSON.stringify(record))
        await settlePublicInstallHandoff()
      }
      await recordPublicInstallHandoff('0.1.13')
      running.version = malformed
      await settlePublicInstallHandoff()
      expect(recordUpdaterLifecycle).not.toHaveBeenCalled()
      expect(existsSync(recordFile())).toBe(false)
    }
  )
})
