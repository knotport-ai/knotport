import type { runProcess } from '@knotport/process-host'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readSignedStableBuild } from './signed-stable-build'

const { build } = vi.hoisted(() => {
  const build: { packaged: boolean; identity: string | null; team: string | null } = {
    packaged: true,
    identity: 'stable',
    team: 'TEAM123456'
  }
  return { build }
})
vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return build.packaged
    }
  }
}))
vi.mock('../../startup/profile-startup/release-user-data-guard', () => ({
  compiledBuildIdentity: () => build.identity
}))
vi.mock('./release-signing-team', () => ({ compiledSigningTeam: () => build.team }))

const BUNDLE = '/fixture/Knotport.app'
const execPath = process.execPath
const codesign = vi.fn<typeof runProcess>()

function answer(result: { code: number | null; timedOut?: boolean }): void {
  codesign.mockResolvedValue({
    signal: null,
    stdout: '',
    stdoutBytes: Buffer.alloc(0),
    stderr: '',
    timedOut: false,
    ...result
  })
}

beforeEach(() => {
  build.packaged = true
  build.identity = 'stable'
  build.team = 'TEAM123456'
  vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
  process.execPath = `${BUNDLE}/Contents/MacOS/Knotport`
  answer({ code: 0 })
})

afterEach(() => {
  process.execPath = execPath
  vi.restoreAllMocks()
  codesign.mockReset()
})

describe('readSignedStableBuild', () => {
  it('accepts a stable release that still carries its release signature', async () => {
    await expect(readSignedStableBuild(codesign)).resolves.toBe(true)
    const [{ program, args }] = codesign.mock.calls[0]
    expect(program).toBe('/usr/bin/codesign')
    expect(args?.at(-1)).toBe(BUNDLE)
    const requirement = args?.find((arg) => arg.startsWith('-R='))
    expect(requirement).toContain('identifier "ai.knotport.app" and anchor apple generic')
    // Any other Developer ID could re-sign a copy that keeps the bundle ID and the stable stamp.
    expect(requirement).toMatch(/ and certificate leaf\[subject\.OU\] = "TEAM123456"$/)
  })

  it.each([
    ['an unsigned or re-signed app', { code: 3 }],
    ['a damaged signature', { code: 1 }],
    ['a check that ran out of time', { code: 0, timedOut: true }],
    ['a check that was killed', { code: null }]
  ])('refuses %s', async (_name, result) => {
    answer(result)
    await expect(readSignedStableBuild(codesign)).resolves.toBe(false)
  })

  it('refuses when the signature cannot be read', async () => {
    codesign.mockRejectedValue(new Error('spawn codesign ENOENT'))
    await expect(readSignedStableBuild(codesign)).resolves.toBe(false)
  })

  it.each([
    ['a development run', () => (build.packaged = false)],
    ['a nightly build', () => (build.identity = 'nightly')],
    ['a build without an identity', () => (build.identity = null)],
    ['a build that does not name its signing team', () => (build.team = null)],
    ['Windows', () => vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')],
    ['Linux', () => vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')],
    ['a binary outside an app bundle', () => (process.execPath = '/usr/local/bin/knotport')]
  ])('refuses %s without asking about its signature', async (_name, arrange) => {
    arrange()
    await expect(readSignedStableBuild(codesign)).resolves.toBe(false)
    expect(codesign).not.toHaveBeenCalled()
  })
})
