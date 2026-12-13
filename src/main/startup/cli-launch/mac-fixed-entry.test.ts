import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { maybeRedirectCliLaunch } from './cli-launch-redirect'

const appFixture = vi.hoisted(() => ({ isPackaged: false, getAppPath: (): string => '' }))
vi.mock('electron', () => ({ app: appFixture }))
vi.mock('../mac-desktop-installation-enrollment', () => ({
  readMacDesktopInstallationEnrollment: () => {
    throw new Error('The fixture has no enrolled original runtime.')
  }
}))

let fixture: string | undefined
afterEach(() => {
  appFixture.isPackaged = false
  appFixture.getAppPath = () => ''
  if (fixture) {
    rmSync(fixture, { recursive: true, force: true })
    fixture = undefined
  }
})

it.skipIf(process.platform !== 'darwin')(
  'launches the ordinary app normally and refuses a secondary package without enrollment',
  async () => {
    fixture = mkdtempSync(join(tmpdir(), 'kp-secondary-launch-'))
    appFixture.isPackaged = true
    const ordinary = join(fixture, 'ordinary')
    const secondary = join(fixture, 'secondary')
    mkdirSync(ordinary)
    mkdirSync(secondary)
    writeFileSync(join(ordinary, 'package.json'), '{}')
    writeFileSync(
      join(secondary, 'package.json'),
      JSON.stringify({
        knotportMacFixedEntry: true,
        knotportMacSecondaryWindow: true
      })
    )
    const { startDesktopAfterEnrollmentCheck } = await import('../desktop-process-launch')
    const start = vi.fn()
    const refuse = Promise.withResolvers<void>()
    appFixture.getAppPath = () => ordinary
    startDesktopAfterEnrollmentCheck(start, () => refuse.resolve(), ['/fixture/app'])
    expect(start).toHaveBeenCalledOnce()
    appFixture.getAppPath = () => secondary
    startDesktopAfterEnrollmentCheck(start, () => refuse.resolve(), ['/fixture/app'])
    await refuse.promise
    expect(start).toHaveBeenCalledOnce()
  }
)

it('keeps fixed Electron startup separate from the packaged command interpreter', () => {
  fixture = mkdtempSync(join(tmpdir(), 'kp-fixed-cli-'))
  const contents = join(fixture, 'Fixture.app', 'Contents')
  const execPath = `${contents}/MacOS/Fixture`
  const resourcesPath = `${contents}/Resources`
  const cli = `${resourcesPath}/app.asar.unpacked/out/cli/index.js`
  const node = `${contents}/Helpers/Knotport Agents.app/Contents/MacOS/Knotport Agents`
  mkdirSync(join(resourcesPath, 'app.asar'), { recursive: true })
  writeFileSync(join(resourcesPath, 'app.asar', 'package.json'), '{"knotportMacFixedEntry":true}')
  const run = vi.fn(() => ({ code: 0, signal: null, stdout: '', stderr: '', timedOut: false }))
  const options = {
    env: { ELECTRON_RUN_AS_NODE: '1' },
    platform: 'darwin' as const,
    isPackaged: true,
    resourcesPath,
    execPath,
    exists: (candidate: unknown) => candidate === cli || candidate === node,
    run
  }
  expect(maybeRedirectCliLaunch({ ...options, argv: [execPath] })).toEqual({ redirected: false })
  expect(run).not.toHaveBeenCalled()
  expect(maybeRedirectCliLaunch({ ...options, argv: [execPath, cli, 'status'] })).toEqual({
    redirected: true,
    status: 0
  })
  expect(run).toHaveBeenCalledWith(
    expect.objectContaining({ program: node, args: [cli, 'status'] })
  )
  expect(run).not.toHaveBeenCalledWith(
    expect.objectContaining({ env: expect.objectContaining({ ELECTRON_RUN_AS_NODE: '1' }) })
  )

  run.mockClear()
  expect(
    maybeRedirectCliLaunch({
      ...options,
      argv: [execPath, cli, 'status'],
      exists: (path) => path === cli
    })
  ).toEqual({
    redirected: true,
    status: 1
  })
  expect(run).not.toHaveBeenCalled()
})

it('refuses an enrolled-window request before ordinary startup when no authority was staged', async () => {
  vi.resetModules()
  const { beginDesktopProcessLaunch, takeDesktopProcessLaunch } =
    await import('../desktop-process-launch')
  const launch = takeDesktopProcessLaunch(['/fixture/app', '--knotport-open-enrolled-window'])
  const ports = { preflightOwner: vi.fn(() => true), startAttached: vi.fn() }
  expect(() => beginDesktopProcessLaunch(launch, ports)).toThrow('authenticated')
  expect(ports.preflightOwner).not.toHaveBeenCalled()
  expect(ports.startAttached).not.toHaveBeenCalled()
})

it.each(
  [
    ['--knotport-run-enrolled-owner'],
    [
      '--knotport-open-enrolled-window',
      '--knotport-window-slot=preview',
      '--knotport-attach-current-sign-in'
    ],
    [
      '--knotport-open-enrolled-window',
      '--knotport-window-slot=preview',
      '--knotport-detach-current-sign-in'
    ]
  ].map((args) => ({ args }))
)('refuses the unprovisioned fixed entry $args before continuing startup', async ({ args }) => {
  const { startDesktopAfterEnrollmentCheck } = await import('../desktop-process-launch')
  const start = vi.fn()
  const refused = Promise.withResolvers<void>()
  startDesktopAfterEnrollmentCheck(start, () => refused.resolve(), ['/fixture/app', ...args])
  await refused.promise
  expect(start).not.toHaveBeenCalled()
})
