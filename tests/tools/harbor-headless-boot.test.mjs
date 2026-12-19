import { expect, it } from 'vitest'
import {
  buildHeadlessLaunchEnv,
  buildKnotportdArgs,
  parseCliArgs,
  parseReadyLine,
  validateReadyPayload
} from '../../benchmarks/kp-bench/adapters/harbor/check-headless-boot.mjs'

it('strips display variables and sets an isolated KNOTPORT_USER_DATA path', () => {
  const env = buildHeadlessLaunchEnv(
    {
      PATH: '/usr/bin',
      DISPLAY: ':99',
      WAYLAND_DISPLAY: 'wayland-0',
      XAUTHORITY: '/tmp/.Xauthority'
    },
    '/tmp/knotport-profile'
  )

  expect(env.DISPLAY).toBeUndefined()
  expect(env.WAYLAND_DISPLAY).toBeUndefined()
  expect(env.XAUTHORITY).toBeUndefined()
  expect(env.KNOTPORT_USER_DATA).toBe('/tmp/knotport-profile')
  expect(env.PATH).toBe('/usr/bin')
})

it('builds headless knotportd CLI flags without desktop serve or headless subcommands', () => {
  expect(buildKnotportdArgs()).toEqual([
    '--port',
    '0',
    '--bind',
    '127.0.0.1',
    '--no-pairing',
    '--json'
  ])
  expect(buildKnotportdArgs({ port: 7123, noPairing: false })).toEqual([
    '--port',
    '7123',
    '--bind',
    '127.0.0.1',
    '--json'
  ])
})

it('extracts and validates a healthy knotport_server_ready payload from mixed stdout', () => {
  const readyLine = JSON.stringify({
    type: 'knotport_server_ready',
    schemaVersion: 1,
    runtimeId: 'rt-123',
    boundEndpoint: 'ws://127.0.0.1:49461',
    health: {
      nodeVersion: '24.22.3',
      platform: 'linux',
      arch: 'x64',
      terminalDaemon: {
        state: 'live',
        selfTest: { ok: true, coverage: 'pty-spawn', verdict: 'healthy' }
      },
      profileStateAuthority: { backend: 'sqlite' }
    }
  })

  const parsed = parseReadyLine(`startup noise\n${readyLine}\ntrailing`)
  expect(validateReadyPayload(parsed)).toEqual({
    runtimeId: 'rt-123',
    boundEndpoint: 'ws://127.0.0.1:49461',
    nodeVersion: '24.22.3',
    platform: 'linux',
    arch: 'x64',
    terminalDaemonState: 'live',
    terminalDaemonCoverage: 'pty-spawn',
    profileStateBackend: 'sqlite'
  })
})

it('rejects degraded terminal daemon readiness and invalid CLI arguments', () => {
  expect(() =>
    validateReadyPayload({
      type: 'knotport_server_ready',
      schemaVersion: 1,
      runtimeId: 'rt-123',
      boundEndpoint: 'ws://127.0.0.1:49461',
      health: {
        nodeVersion: '24.22.3',
        terminalDaemon: { state: 'degraded', selfTest: { ok: false } }
      }
    })
  ).toThrow('Terminal daemon is not healthy')

  expect(() => parseCliArgs(['--timeout-ms', '0'])).toThrow(
    '--timeout-ms expects a positive integer'
  )
  expect(() => parseCliArgs(['--unknown-flag'])).toThrow('Unknown argument: --unknown-flag')
})
