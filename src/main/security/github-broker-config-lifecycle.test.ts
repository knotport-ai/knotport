import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { runGithubBrokerCommand } from './github-broker-command'
import { githubBrokerCredential } from './github-broker-credentials'
import { issueSessionCapabilityToken } from './session-capability-token'

const cli = vi.hoisted(() => ({
  active: '',
  lookup: vi.fn<(account?: string) => Promise<string>>()
}))
vi.mock('../git/command-runner/hosted-cli/gh-exec-file', () => ({
  ghExecFileAsync: async (args: string[]) => {
    const user = args.indexOf('--user')
    return { stdout: await cli.lookup(user === -1 ? undefined : args[user + 1]), stderr: '' }
  }
}))
vi.mock('../github/accounts/gh-account-token', () => ({
  resolveGhAccountToken: ({ user }: { user: string }) => cli.lookup(user),
  stripAmbientGhTokenEnv: () => ({})
}))

const first = randomUUID()
const next = randomUUID()
const identities = new Map<string, 'first' | 'next'>([
  [first, 'first'],
  [next, 'next']
])
const read = { command: 'repo view', args: [] }
let root: string
let config: string
let saved: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'knotport-config-lifecycle-'))
  config = join(root, 'gh')
  saved = join(root, 'gh-unavailable')
  await mkdir(config)
  vi.stubEnv('GH_CONFIG_DIR', config)
  vi.spyOn(console, 'info').mockImplementation(() => {})
  cli.active = first
  cli.lookup.mockReset().mockImplementation(async (account) => {
    if (account === 'fixture-pinned') {
      return first
    }
    if (!cli.active) {
      throw new Error('Fixture CLI is signed out')
    }
    return cli.active
  })
})

afterEach(async () => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  vi.useRealTimers()
  await rm(root, { recursive: true, force: true })
})

function broker(account?: string) {
  const id = randomUUID()
  const owner = { botId: id, sessionId: id, principalKind: 'worker', actsFor: 'owner' } as const
  const parent = issueSessionCapabilityToken(owner)
  const { token } = issueSessionCapabilityToken({
    ...owner,
    github: {
      repository: 'fixture/repo',
      ...(account ? { account } : {}),
      parentTokenId: parent.payload.tokenId,
      writable: false
    }
  })
  const readRemote = vi.fn(async (_url: string, init: RequestInit) => {
    // A prior CLI value still verifies upstream after a local account switch or logout.
    const credential = new Headers(init.headers).get('authorization')?.slice('Bearer '.length)
    return Response.json({ identity: credential && identities.get(credential) })
  })
  const run = () =>
    runGithubBrokerCommand(token, read, undefined, {
      loadCredential: githubBrokerCredential,
      fetch: readRemote
    }).then(
      ({ data }) => {
        const result = data as { identity?: string }
        return result.identity === 'first' || result.identity === 'next'
          ? result.identity
          : 'unexpected'
      },
      () => 'refused'
    )
  return { run, readRemote }
}

it.each(['missing', 'nonregular'])(
  'follows the CLI while config is %s and denies sign-out',
  async (kind) => {
    if (kind === 'nonregular') {
      await mkdir(join(config, 'hosts.yml'))
    }
    const { run, readRemote } = broker()
    expect(await run()).toBe('first')
    cli.active = next
    expect(await run()).toBe('next')
    cli.active = ''
    expect(await run()).toBe('refused')
    expect(readRemote).toHaveBeenCalledTimes(2)
    cli.active = next
    expect(await run()).toBe('next')
  }
)

it('refuses a reply after an account switch while the config is missing', async () => {
  const { run, readRemote } = broker()
  const arrived = Promise.withResolvers<void>()
  const response = Promise.withResolvers<Response>()
  readRemote.mockImplementationOnce(async () => {
    arrived.resolve()
    return response.promise
  })
  const inFlight = run()
  await arrived.promise
  cli.active = next
  response.resolve(Response.json({ identity: 'first' }))
  expect(await inFlight).toBe('refused')
  expect(await run()).toBe('next')
})

it('does not revive cached authorization when an unchanged config directory comes back', async () => {
  await writeFile(join(config, 'hosts.yml'), 'fixture auth state')
  const { run, readRemote } = broker()
  expect(await run()).toBe('first')
  await rename(config, saved)
  cli.active = ''
  expect(await run()).toBe('refused')
  expect(readRemote).toHaveBeenCalledTimes(1)
  cli.active = next
  expect(await run()).toBe('next')
  await rename(saved, config)
  expect(await run()).toBe('next')
})

it('retires the previous config generation after an observed untrackable interval', async () => {
  await writeFile(join(config, 'hosts.yml'), 'fixture auth state')
  const { run } = broker()
  expect(await run()).toBe('first')
  vi.stubEnv('GH_CONFIG_DIR', saved)
  cli.active = next
  expect(await run()).toBe('next')
  vi.stubEnv('GH_CONFIG_DIR', config)
  expect(await run()).toBe('next')
})

it('drops a delayed reply after a config directory is temporarily removed and restored', async () => {
  await writeFile(join(config, 'hosts.yml'), 'fixture auth state')
  const { run, readRemote } = broker()
  expect(await run()).toBe('first')
  const arrived = Promise.withResolvers<void>()
  const response = Promise.withResolvers<Response>()
  readRemote.mockImplementationOnce(async () => {
    arrived.resolve()
    return response.promise
  })
  const inFlight = run()
  await arrived.promise
  await rename(config, saved)
  cli.active = next
  await rename(saved, config)
  response.resolve(Response.json({ identity: 'first' }))
  expect(await inFlight).toBe('refused')
  expect(await run()).toBe('next')
})

it('retires a missing-config lookup after a replacement restores tracked authorization', async () => {
  const { run, readRemote } = broker()
  const entered = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<string>()
  cli.lookup.mockImplementationOnce(() => {
    entered.resolve()
    return finish.promise
  })
  const inFlight = run()
  await entered.promise
  await writeFile(join(config, 'hosts.yml'), 'restored fixture auth state')
  finish.resolve(first)
  expect(await inFlight).toBe('refused')
  expect(readRemote).not.toHaveBeenCalled()
  expect(await run()).toBe('first')
})

it.each(['replacement', 'same credential'] as const)(
  'handles an in-flight response after cache expiry and reload with %s',
  async (reload) => {
    await writeFile(join(config, 'hosts.yml'), 'unchanged fixture auth state')
    vi.useFakeTimers({ toFake: ['Date'] })
    const { run, readRemote } = broker()
    expect(await run()).toBe('first')
    const arrived = Promise.withResolvers<void>()
    const response = Promise.withResolvers<Response>()
    readRemote.mockImplementationOnce(async () => {
      arrived.resolve()
      return response.promise
    })
    const inFlight = run()
    await arrived.promise
    vi.setSystemTime(Date.now() + 5 * 60_000 + 1)
    if (reload === 'replacement') {
      cli.active = next
    }
    const current = reload === 'replacement' ? 'next' : 'first'
    expect(await run()).toBe(current)
    response.resolve(Response.json({ identity: 'first' }))
    expect(await inFlight).toBe(reload === 'replacement' ? 'refused' : 'first')
    expect(await run()).toBe(current)
    expect(cli.lookup).toHaveBeenCalledTimes(2)
  }
)

it('retires other cached active leases when a second owner observes a replacement, preserving a pinned read', async () => {
  await writeFile(join(config, 'hosts.yml'), 'unchanged fixture auth state')
  const active = broker()
  const pinned = broker('fixture-pinned')
  expect(await active.run()).toBe('first')
  expect(await pinned.run()).toBe('first')
  const heldReads = [active, pinned].map(({ readRemote }) => {
    const arrived = Promise.withResolvers<void>()
    const response = Promise.withResolvers<Response>()
    readRemote.mockImplementationOnce(async () => {
      arrived.resolve()
      return response.promise
    })
    return { arrived: arrived.promise, response }
  })
  const activeRead = active.run()
  const pinnedRead = pinned.run()
  await Promise.all(heldReads.map(({ arrived }) => arrived))
  cli.active = next
  expect(await broker().run()).toBe('next')
  for (const { response } of heldReads) {
    response.resolve(Response.json({ identity: 'first' }))
  }
  expect(await activeRead).toBe('refused')
  expect(await pinnedRead).toBe('first')
  expect(await active.run()).toBe('next')
  expect(await pinned.run()).toBe('first')
})

it.each(['replacement', 'same credential'] as const)(
  'orders two overlapping CLI lookups when the second returns a %s',
  async (reload) => {
    await writeFile(join(config, 'hosts.yml'), 'unchanged fixture auth state')
    const entered = Promise.withResolvers<void>()
    const finish = Promise.withResolvers<string>()
    cli.lookup.mockImplementationOnce(() => {
      entered.resolve()
      return finish.promise
    })
    const old = broker()
    const pending = old.run()
    await entered.promise
    if (reload === 'replacement') {
      cli.active = next
    }
    const current = reload === 'replacement' ? 'next' : 'first'
    expect(await broker().run()).toBe(current)
    finish.resolve(first)
    expect(await pending).toBe(reload === 'replacement' ? 'refused' : 'first')
    expect(await old.run()).toBe(current)
  }
)

it('refuses an older lookup after the credential was replaced and then restored', async () => {
  await writeFile(join(config, 'hosts.yml'), 'unchanged fixture auth state')
  expect(await broker().run()).toBe('first')
  const entered = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<string>()
  cli.lookup.mockImplementationOnce(() => {
    entered.resolve()
    return finish.promise
  })
  const old = broker()
  const pending = old.run()
  await entered.promise
  cli.active = next
  expect(await broker().run()).toBe('next')
  cli.active = first
  expect(await broker().run()).toBe('first')
  finish.resolve(first)
  expect(await pending).toBe('refused')
  expect(await old.run()).toBe('first')
})
