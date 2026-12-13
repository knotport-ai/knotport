import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  resolveCompatibilityCliCommand,
  resolvePackagedWindowsCompatibilityCommand
} from './runtime-compatibility'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('resolvePackagedWindowsCompatibilityCommand', () => {
  it('accepts the packaged launcher path a shared tool process publishes', () => {
    vi.stubEnv('KNOTPORT_WINDOWS_PACKAGED_CLI_LAUNCHER', '1')
    vi.stubEnv(
      'KNOTPORT_CLI_COMMAND',
      'C:\\Users\\alice\\AppData\\Local\\Programs\\knotport\\resources\\bin\\knotport.exe'
    )
    expect(resolvePackagedWindowsCompatibilityCommand()).toBe('knotport')
  })

  it('accepts a POSIX knotport-ide path', () => {
    vi.stubEnv('KNOTPORT_WINDOWS_PACKAGED_CLI_LAUNCHER', '1')
    vi.stubEnv('KNOTPORT_CLI_COMMAND', '/opt/knotport/knotport-ide')
    expect(resolvePackagedWindowsCompatibilityCommand()).toBe('knotport-ide')
  })

  it('accepts mixed-case Windows executable basenames', () => {
    vi.stubEnv('KNOTPORT_WINDOWS_PACKAGED_CLI_LAUNCHER', '1')
    vi.stubEnv('KNOTPORT_CLI_COMMAND', 'C:\\Program Files\\Knotport\\resources\\bin\\Knotport.exe')
    expect(resolvePackagedWindowsCompatibilityCommand()).toBe('knotport')
  })

  it('still refuses anything that is not the Knotport launcher', () => {
    vi.stubEnv('KNOTPORT_WINDOWS_PACKAGED_CLI_LAUNCHER', '1')
    vi.stubEnv('KNOTPORT_CLI_COMMAND', 'C:\\Tools\\knotport-dev.exe')
    expect(() => resolvePackagedWindowsCompatibilityCommand()).toThrow(
      'did not provide a valid resume command'
    )
  })
})

describe('resolveCompatibilityCliCommand', () => {
  it('names a dev launcher path as knotport-dev', () => {
    vi.stubEnv('KNOTPORT_CLI_COMMAND', '/home/alice/knotport/out/knotport-dev')
    expect(resolveCompatibilityCliCommand()).toBe('knotport-dev')
  })
})
