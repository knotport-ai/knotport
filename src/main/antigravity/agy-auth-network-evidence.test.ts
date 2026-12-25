import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AGY_LOG_TAIL_BYTES,
  agyLogShowsNetworkAuthFailure,
  agyStartupAuthIsTransient,
  readAgyProcessLogTail
} from './agy-auth-network-evidence'

const PID = 22060
let logDirectory = ''

beforeEach(async () => {
  logDirectory = join(await mkdtemp(join(tmpdir(), 'knotport-agy-auth-evidence-')), 'log')
  await mkdir(logDirectory)
})
afterEach(async () => {
  await rm(join(logDirectory, '..'), { recursive: true, force: true })
})

const writeLog = (name: string, text: string) => writeFile(join(logDirectory, name), text)

describe('agyLogShowsNetworkAuthFailure', () => {
  it.each([
    'token refresh failed due to network error: Post "https://oauth2.googleapis.com/token": dial tcp: lookup oauth2.googleapis.com: no such host',
    'keyringAuth: token validation failed due to network error (token may still be valid)',
    'dial tcp: lookup oauth2.googleapis.com on 192.168.1.1:53: no such host',
    'Post "https://oauth2.googleapis.com/token": dial tcp 142.250.0.1:443: i/o timeout',
    'connect: network is unreachable'
  ])('reads a network failure: %s', (line) => {
    expect(agyLogShowsNetworkAuthFailure(`I starting\n${line}\n`)).toBe(true)
  })

  it('reads a signed-out log and a refused refresh token as no outage', () => {
    expect(agyLogShowsNetworkAuthFailure('W You are not logged into Antigravity.')).toBe(false)
    expect(
      agyLogShowsNetworkAuthFailure(
        'W token refresh failed due to network error: i/o timeout\nE oauth2: "invalid_grant"'
      )
    ).toBe(false)
  })
})

describe('readAgyProcessLogTail', () => {
  it("reads this process's latest log only, and only its last 16 KiB", async () => {
    await writeLog(`acp-server-20261224_100000-${PID}.log`, 'older run')
    await writeLog('acp-server-20261224_123827-1.log', 'another process')
    await writeLog(`acp-server-20261224_123827-${PID}.log`, `${'x'.repeat(AGY_LOG_TAIL_BYTES)}tail`)
    const tail = await readAgyProcessLogTail(logDirectory, PID)
    expect(tail).toHaveLength(AGY_LOG_TAIL_BYTES)
    expect(tail?.endsWith('tail')).toBe(true)
  })

  it('finds no log without a directory, a PID, or a file for that PID', async () => {
    await writeLog('acp-server-20261224_123827-1.log', 'another process')
    expect(await readAgyProcessLogTail(undefined, PID)).toBeUndefined()
    expect(await readAgyProcessLogTail(logDirectory, undefined)).toBeUndefined()
    expect(await readAgyProcessLogTail(logDirectory, PID)).toBeUndefined()
    expect(await readAgyProcessLogTail(join(logDirectory, 'missing'), PID)).toBeUndefined()
  })
})

describe('agyStartupAuthIsTransient', () => {
  const env = { HOME: '/home/someone' }
  const offline = { isOnline: () => false }
  const online = { isOnline: () => true, lookup: async () => ({}) }

  it("decides by agy's own log when there is one, without probing the host", async () => {
    await writeLog(
      `acp-server-20261224_123827-${PID}.log`,
      'W token refresh failed due to network error: dial tcp: lookup oauth2.googleapis.com: no such host'
    )
    const credentialPresence = vi.fn(async () => 'present' as const)
    const isOnline = vi.fn(() => true)
    const child = { pid: PID, env, logDirectory }
    expect(await agyStartupAuthIsTransient(child, { isOnline, credentialPresence })).toBe(true)

    await writeLog(
      `acp-server-20261224_123827-${PID}.log`,
      'W You are not logged into Antigravity.'
    )
    expect(await agyStartupAuthIsTransient(child, { ...offline, credentialPresence })).toBe(false)
    expect(isOnline).not.toHaveBeenCalled()
    expect(credentialPresence).not.toHaveBeenCalled()
  })

  it('without a log, reads a stored login on a host that cannot reach Google as the outage', async () => {
    const child = { pid: PID, env, logDirectory }
    const present = vi.fn(async () => 'present' as const)
    expect(
      await agyStartupAuthIsTransient(child, { ...offline, credentialPresence: present })
    ).toBe(true)
    expect(present).toHaveBeenCalledWith('/home/someone', env)
    const unresolved = {
      isOnline: () => true,
      lookup: () => Promise.reject(new Error('ENOTFOUND'))
    }
    expect(
      await agyStartupAuthIsTransient(child, { ...unresolved, credentialPresence: present })
    ).toBe(true)
  })

  it('without a log, keeps a missing login and an online host as signed out', async () => {
    const child = { pid: PID, env, logDirectory }
    const absent = vi.fn(async () => 'absent' as const)
    expect(await agyStartupAuthIsTransient(child, { ...offline, credentialPresence: absent })).toBe(
      false
    )
    const locked = vi.fn(async () => 'locked' as const)
    expect(await agyStartupAuthIsTransient(child, { ...offline, credentialPresence: locked })).toBe(
      false
    )
    // Online, the refusal stands without reading the keyring.
    const present = vi.fn(async () => 'present' as const)
    expect(await agyStartupAuthIsTransient(child, { ...online, credentialPresence: present })).toBe(
      false
    )
    expect(present).not.toHaveBeenCalled()
  })
})
