import { BotIdSchema } from '../../../shared/conversations/chat-view'
import { afterEach, expect, it, vi } from 'vitest'
import { hardenForThisTest } from '../../security/nightly-hardening.test-fixture'
import { BOT_AGENTS } from '../../../shared/bot-types'
import { makeTestBot } from '../bot.test-fixture'
import { AccountIdSchema } from '../../../shared/conversations/people'
import { setActiveSink } from '../../observability/tracer'
import { ChatRequestError } from '../../people/chat/chat-sync-client'
import { OwnerCommandSigningKeyError } from '../../security/owner-command-signer-storage'
import { BotHostRegistration } from './bot-host-registration'
import { BotDirectorySync, type BotDirectorySyncDeps } from './bot-directory-sync'

const account = AccountIdSchema.parse('acct_testdirectory')
const bot = makeTestBot({ id: 'sample-local-bot', name: 'Private display name' })

const instances: BotDirectorySync[] = []

/** The server's answer to a registration: every requested bot, as stored. */
function answerOf(
  request: Parameters<BotDirectorySyncDeps['registerBots']>[1],
  extra: Partial<Awaited<ReturnType<BotDirectorySyncDeps['registerBots']>>> = {}
): Awaited<ReturnType<BotDirectorySyncDeps['registerBots']>> {
  return {
    bots: request.bots.map((entry) => ({
      ...entry,
      owner_account_id: account,
      host_online: true,
      updated_at: '2026-01-01T00:00:00Z'
    })),
    ...extra
  }
}
function setup(overrides: Partial<BotDirectorySyncDeps> = {}) {
  const registerBots = vi.fn<BotDirectorySyncDeps['registerBots']>(async (_, request) =>
    answerOf(request)
  )
  const states: string[] = []
  const directory: BotDirectorySync = new BotDirectorySync({
    getAccountId: () => account,
    isSignedIn: () => true,
    withAuth: async (call) => ({
      status: 'ok',
      value: await call({ baseUrl: 'https://example.test', accessToken: 'synthetic-session' })
    }),
    listBots: () => [bot],
    registerBots,
    onRegisteredBotsChanged: () => states.push(directory.snapshot().syncState),
    ...overrides
  })
  instances.push(directory)
  return { directory, registerBots, states }
}

afterEach(() => {
  setActiveSink(null)
  for (const directory of instances.splice(0)) {
    directory.dispose()
  }
  vi.useRealTimers()
})

it('announces that its bots understand discussions, without which the server refuses one', async () => {
  const { directory, registerBots } = setup()
  await directory.onSignedIn()
  expect(registerBots.mock.calls[0]?.[1].bots[0]?.capabilities).toMatchObject({ bot_discussion: 2 })
})

it.each([
  ['a regular build', () => undefined],
  ['a build that hardens turns for other people', hardenForThisTest]
])('announces discussions alike for a bot on every agent in %s', async (_name, setBuild) => {
  setBuild()
  const { directory, registerBots } = setup({
    listBots: () => BOT_AGENTS.map((agent) => ({ ...bot, id: `bot-${agent}`, agent }))
  })
  await directory.onSignedIn()
  const { bots } = registerBots.mock.calls[0]![1]
  expect(bots.map(({ agent_kind }) => agent_kind)).toEqual([...BOT_AGENTS])
  for (const { capabilities } of bots) {
    expect(capabilities).toEqual({ web_search: true, bot_discussion: 2 })
  }
})

it('publishes the initial sync, without flicker on keepalive, and clears on sign-out', async () => {
  const { directory, states } = setup()
  expect(directory.snapshot().syncState).toBe('idle')
  await directory.onSignedIn()
  expect(states).toEqual(['syncing', 'ready'])
  expect(directory.snapshot()).toMatchObject({ registeredLocalIds: [bot.id], failure: null })
  await directory.syncNow()
  expect(states).toEqual(['syncing', 'ready'])
  directory.onSignedOut()
  expect(directory.snapshot()).toMatchObject({
    syncState: 'idle',
    registeredLocalIds: [],
    failure: null
  })
})

it('registers the shipped drawing a bot shows, and its face when the picture cannot be read', async () => {
  const shown = vi.fn(async () => new Map([[bot.id, { kind: 'drawing', name: 'fox' } as const]]))
  const { directory, registerBots } = setup({ sharedPictures: shown })
  await directory.onSignedIn()
  expect(shown).toHaveBeenCalledWith([bot])
  expect(registerBots.mock.calls[0]?.[1].bots[0]?.avatar_descriptor).toMatchObject({
    source: 'uploaded',
    uploaded_asset: 'knotport-drawing:fox'
  })

  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const unreadable = setup({
    sharedPictures: async () => {
      throw new Error('EACCES')
    }
  })
  await unreadable.directory.onSignedIn()
  expect(unreadable.registerBots.mock.calls[0]?.[1].bots[0]?.avatar_descriptor).toMatchObject({
    source: 'generated',
    uploaded_asset: null
  })
  expect(unreadable.directory.snapshot().syncState).toBe('ready')
  warn.mockRestore()
})

it('reports an empty local list as ready without contacting the server', async () => {
  const { directory, registerBots } = setup({ listBots: () => [] })
  await directory.onSignedIn()
  expect(directory.snapshot()).toMatchObject({ syncState: 'ready', registeredLocalIds: [] })
  expect(registerBots).not.toHaveBeenCalled()
})

it('shares work with sign-in, throttles automatic requests, and allows immediate manual recovery', async () => {
  vi.useFakeTimers()
  const { directory, registerBots, states } = setup()
  registerBots
    .mockRejectedValueOnce(new TypeError('fetch failed'))
    .mockRejectedValueOnce(new Error('unknown'))
  const first = directory.onSignedIn()
  expect(directory.refresh(false)).toBe(first)
  await first
  expect(states).toEqual(['syncing', 'failed'])
  expect(directory.snapshot().failure).toBe('network')
  const retry = directory.refresh(false)
  expect(directory.refresh(true)).toBe(retry)
  await retry
  await directory.refresh(false)
  expect(registerBots).toHaveBeenCalledTimes(2)
  expect(directory.snapshot().failure).toBe('unknown')
  await directory.refresh(true)
  await directory.refresh(true)
  expect(registerBots).toHaveBeenCalledTimes(3)
  expect(directory.snapshot()).toMatchObject({
    syncState: 'ready',
    registeredLocalIds: [bot.id],
    failure: null
  })
  await vi.advanceTimersByTimeAsync(15_000)
  await directory.refresh(false)
  expect(registerBots).toHaveBeenCalledTimes(4)
})

it('retries a startup list error quickly, then backs off slowly while auth is withdrawn', async () => {
  vi.useFakeTimers()
  const listBots = vi
    .fn(() => [bot])
    .mockImplementationOnce(() => {
      throw new Error('still opening')
    })
  let available = false
  const { directory, registerBots } = setup({
    keepaliveMs: 100,
    retryMs: 100,
    listBots,
    withAuth: async (call) =>
      available
        ? { status: 'ok', value: await call({ baseUrl: 'https://example.test', accessToken: '' }) }
        : { status: 'off' }
  })
  await directory.onSignedIn()
  // A bot store that is still opening is a prerequisite, not a verdict: retry on the fast schedule.
  expect(directory.snapshot()).toMatchObject({
    failure: 'unknown',
    blockedBy: null,
    retryAt: Date.now() + 100
  })
  await vi.advanceTimersByTimeAsync(200)
  // A withdrawn session needs a sign-in event: poll it on the slow keepalive schedule instead.
  expect(directory.snapshot()).toMatchObject({
    failure: 'auth',
    registeredLocalIds: [],
    retryAt: Date.now() + 100
  })
  available = true
  await vi.advanceTimersByTimeAsync(100)
  expect(registerBots).toHaveBeenCalledOnce()
  expect(directory.snapshot()).toMatchObject({ syncState: 'ready', retryAt: null })
  directory.onSignedOut()
  await vi.advanceTimersByTimeAsync(1_000)
  expect(registerBots).toHaveBeenCalledOnce()
})

it.each([
  ['BOT_HOST_MISMATCH', 409, 'host_mismatch', 'host'],
  ['BOT_HOST_ACTIVATION_REQUIRED', 409, 'activation_required', 'sign-in'],
  ['BOT_REPRESENTATION_CHANGED', 409, 'activation_required', 'sign-in'],
  ['UNAUTHORIZED', 401, 'auth', 'sign-in']
] as const)(
  'clears previously registered IDs after %s',
  async (code, status, failure, blockedBy) => {
    const { directory, registerBots } = setup()
    await directory.onSignedIn()
    registerBots.mockRejectedValueOnce(new ChatRequestError(status, code, null, false, null))
    await directory.syncNow()
    expect(directory.snapshot()).toMatchObject({
      syncState: 'failed',
      registeredLocalIds: [],
      failure,
      blockedBy
    })
  }
)

it('never publishes a registration completed after sign-out', async () => {
  const { directory, registerBots } = setup()
  registerBots.mockImplementationOnce(async () => {
    directory.onSignedOut()
    return { bots: [] }
  })
  await directory.onSignedIn()
  expect(directory.snapshot()).toMatchObject({ syncState: 'idle', registeredLocalIds: [] })
})

it('keeps disabled sync off even on manual retry', async () => {
  const { directory, registerBots } = setup({ off: true })
  await directory.refresh(true)
  expect(directory.snapshot()).toMatchObject({
    syncState: 'failed',
    failure: 'sync_disabled',
    off: true
  })
  expect(registerBots).not.toHaveBeenCalled()
})

it('records only safe categories and counts for a failed registration', async () => {
  const records: unknown[] = []
  setActiveSink({ push: (record) => records.push(record), flush() {}, close() {} })
  const { directory, registerBots } = setup()
  registerBots.mockRejectedValueOnce(
    new ChatRequestError(503, 'PRIVATE_CODE', 'private@example.test body', false, null)
  )
  await directory.onSignedIn()
  expect(records).toHaveLength(2)
  expect(records[0]).toMatchObject({
    name: 'people.botDirectory.sync',
    attributes: { state: 'syncing' }
  })
  expect(records[1]).toMatchObject({
    attributes: {
      state: 'failed',
      localCount: 1,
      registeredCount: 0,
      skippedCount: 1,
      accountMatch: true,
      failure: 'server_error',
      status: 503
    }
  })
  const serialized = JSON.stringify(records)
  for (const value of [
    account,
    bot.id,
    bot.name,
    'synthetic-session',
    'PRIVATE_CODE',
    'example.test',
    'body'
  ]) {
    expect(serialized).not.toContain(value)
  }
})

it('exposes an incomplete registration and recovers on retry', async () => {
  const { directory, registerBots } = setup()
  registerBots.mockResolvedValueOnce({ bots: [] })
  await directory.onSignedIn()
  expect(directory.snapshot()).toMatchObject({
    syncState: 'failed',
    failure: 'server_error',
    registeredLocalIds: []
  })
  await directory.refresh(true)
  expect(directory.snapshot()).toMatchObject({ syncState: 'ready', registeredLocalIds: [bot.id] })
})

it('replaces path-like display names before they can reject the entire batch', async () => {
  const { directory, registerBots } = setup({
    listBots: () => [bot, makeTestBot({ id: 'second', name: '~/private-folder' })]
  })
  await directory.onSignedIn()
  expect(registerBots.mock.calls[0]?.[1].bots.map((entry) => entry.display_name)).toEqual([
    bot.name,
    'second'
  ])
})

it('retries a transient renewal failure inside the 40 second host lease', async () => {
  vi.useFakeTimers()
  const { directory, registerBots } = setup()
  await directory.onSignedIn()
  registerBots.mockRejectedValueOnce(new TypeError('fetch failed'))
  await vi.advanceTimersByTimeAsync(25000)
  expect(directory.snapshot()).toMatchObject({ failure: 'network', registeredLocalIds: [bot.id] })
  await vi.advanceTimersByTimeAsync(3000)
  expect(registerBots).toHaveBeenCalledTimes(3)
  expect(directory.snapshot().syncState).toBe('ready')
})

it.each(['same', 'sign-out', 'account', 'host', 'missing', 'failed'])(
  'only confirms a fresh registration on the original account and host (%s)',
  async (scenario) => {
    const id = BotIdSchema.parse(bot.id)
    let owner = account
    let host = 'original'
    const sync = vi.fn(async () => ({ ids: [id], blockedBy: null }))
    const { directory } = setup({
      getAccountId: () => owner,
      preview: {
        hasEntries: () => true,
        hasPendingWork: () => false,
        resetInspection: () => {},
        snapshot: () => ({
          admittedIds: [id],
          localIds: [],
          retiredIds: [],
          removableIds: [],
          refusedIds: [],
          inspection: undefined
        }),
        sync
      }
    })
    await directory.onSignedIn()
    expect(
      directory.prepareBotHostRecovery([BotIdSchema.parse('peer')], () => host)
    ).toBeUndefined()
    const recover = directory.prepareBotHostRecovery([id], () => host)
    expect(recover).toBeDefined()
    sync.mockImplementationOnce(async () => {
      if (scenario === 'sign-out') {
        directory.onSignedOut()
      }
      if (scenario === 'account') {
        owner = AccountIdSchema.parse('acct_changed')
      }
      if (scenario === 'host') {
        host = 'changed'
      }
      if (scenario === 'failed') {
        throw new TypeError('fetch failed')
      }
      return { ids: scenario === 'missing' ? [] : [id], blockedBy: null }
    })
    expect(await recover?.()).toBe(scenario === 'same')
    expect(sync).toHaveBeenCalledTimes(2)
  }
)

it.each(['online', 'offline', 'other-owner', 'legacy'])(
  'checks the signed host response before allowing a retry (%s)',
  async (scenario) => {
    const registration = new BotHostRegistration(
      { requestBotHostChallenge: vi.fn(), applyBotHostOperation: vi.fn() },
      () => {
        throw new Error('Unexpected live signing')
      }
    )
    const sync = vi.spyOn(registration, 'sync').mockImplementation(async (_, owner, request) => ({
      bots: request.bots.map((entry) => ({
        ...entry,
        owner_account_id: scenario === 'other-owner' ? AccountIdSchema.parse('acct_other') : owner,
        host_online: scenario !== 'offline',
        updated_at: '2026-01-01T00:00:00Z'
      })),
      refused_bot_ids: []
    }))
    const { directory } = setup({ hostRegistration: registration })
    await directory.onSignedIn()
    if (scenario === 'legacy') {
      sync.mockResolvedValueOnce(null)
    }
    const recover = directory.prepareBotHostRecovery([BotIdSchema.parse(bot.id)], () => 'original')
    expect(await recover?.()).toBe(scenario === 'online')
    expect(sync).toHaveBeenCalledTimes(2)
  }
)

function signedHostRegistration() {
  const registration = new BotHostRegistration(
    { requestBotHostChallenge: vi.fn(), applyBotHostOperation: vi.fn() },
    () => {
      throw new Error('Unexpected live signing')
    }
  )
  const sync = vi.spyOn(registration, 'sync').mockImplementation(async (_, owner, request) => ({
    bots: request.bots.map((entry) => ({
      ...entry,
      owner_account_id: owner,
      host_online: true,
      updated_at: '2026-01-01T00:00:00Z'
    })),
    refused_bot_ids: []
  }))
  return { registration, sync }
}

it('classifies signing-key failures explicitly, stops blind retry loops, and recovers on explicit retry', async () => {
  vi.useFakeTimers()
  const records: unknown[] = []
  setActiveSink({ push: (record) => records.push(record), flush() {}, close() {} })
  const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    const { registration, sync } = signedHostRegistration()
    sync.mockRejectedValueOnce(
      new OwnerCommandSigningKeyError('Failed to unseal device signing key with secure storage', {
        code: 'unseal_failed'
      })
    )
    const { directory, states } = setup({ hostRegistration: registration, retryMs: 100 })
    await directory.onSignedIn()
    expect(directory.snapshot()).toMatchObject({
      syncState: 'failed',
      failure: 'signing_key_unavailable',
      blockedBy: null,
      registeredLocalIds: [],
      retryAt: null
    })
    // Advancing timers must not spin in blind 60-second retry loops on local signing-key errors.
    await vi.advanceTimersByTimeAsync(180_000)
    expect(sync).toHaveBeenCalledTimes(1)
    expect(records.at(-1)).toMatchObject({
      name: 'people.botDirectory.sync',
      attributes: {
        state: 'failed',
        failure: 'signing_key_unavailable',
        errorName: 'OwnerCommandSigningKeyError',
        errorCode: 'unseal_failed'
      }
    })
    // Explicit recovery (manual retry / wake / sign-in) still heals once the key is available.
    await directory.recover()
    expect(directory.snapshot()).toMatchObject({
      syncState: 'ready',
      failure: null,
      registeredLocalIds: [bot.id],
      retryAt: null
    })
    expect(states).toEqual(['syncing', 'failed', 'syncing', 'ready'])
    expect(sync).toHaveBeenCalledTimes(2)
  } finally {
    warnSpy.mockRestore()
  }
})

it('treats a consumed host challenge as a transient server fault', async () => {
  vi.useFakeTimers()
  const { directory, registerBots } = setup({ retryMs: 100 })
  registerBots.mockRejectedValueOnce(
    new ChatRequestError(409, 'BOT_HOST_CHALLENGE_INVALID', null, false, null)
  )
  await directory.onSignedIn()
  expect(directory.snapshot()).toMatchObject({
    syncState: 'failed',
    failure: 'server_error',
    blockedBy: null,
    retryAt: Date.now() + 100
  })
  await vi.advanceTimersByTimeAsync(100)
  expect(directory.snapshot()).toMatchObject({ syncState: 'ready', registeredLocalIds: [bot.id] })
})

it('doubles the transient retry delay per failure and caps it at one minute', async () => {
  vi.useFakeTimers()
  const { directory, registerBots } = setup()
  registerBots.mockRejectedValue(new TypeError('fetch failed'))
  await directory.onSignedIn()
  const delays: number[] = []
  for (let attempt = 0; attempt < 7; attempt += 1) {
    const { retryAt } = directory.snapshot()
    if (retryAt === null) {
      throw new Error('expected a scheduled retry')
    }
    delays.push(retryAt - Date.now())
    await vi.advanceTimersByTimeAsync(retryAt - Date.now())
  }
  expect(delays).toEqual([2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000])
  expect(registerBots).toHaveBeenCalledTimes(8)
})

it('joins repeated sign-ins and coalesces requests made during an in-flight pass', async () => {
  vi.useFakeTimers()
  const { directory, registerBots } = setup()
  let release: (() => void) | undefined
  registerBots.mockImplementationOnce(
    (_, request) =>
      new Promise((resolve) => {
        release = () => resolve(answerOf(request))
      })
  )
  const first = directory.onSignedIn()
  // A second restart-style sign-in before the pass starts joins it.
  expect(directory.onSignedIn()).toBe(first)
  await vi.advanceTimersByTimeAsync(0)
  expect(registerBots).toHaveBeenCalledTimes(1)
  // Everything requested while the server is still answering shares one follow-up pass.
  const queued = directory.syncNow()
  expect(queued).not.toBe(first)
  expect(directory.syncNow()).toBe(queued)
  expect(directory.refresh(false)).toBe(queued)
  directory.scheduleSync()
  await vi.advanceTimersByTimeAsync(250)
  release?.()
  await first
  await queued
  expect(registerBots).toHaveBeenCalledTimes(2)
  expect(directory.snapshot()).toMatchObject({ syncState: 'ready', registeredLocalIds: [bot.id] })
})

it('recovers immediately after a reconnect and restarts the backoff', async () => {
  vi.useFakeTimers()
  const { directory, registerBots } = setup({ retryMs: 1_000 })
  registerBots
    .mockRejectedValueOnce(new TypeError('fetch failed'))
    .mockRejectedValueOnce(new TypeError('fetch failed'))
  await directory.onSignedIn()
  await vi.advanceTimersByTimeAsync(1_000)
  expect(directory.snapshot()).toMatchObject({ failure: 'network', retryAt: Date.now() + 2_000 })
  await directory.recover()
  expect(registerBots).toHaveBeenCalledTimes(3)
  expect(directory.snapshot()).toMatchObject({ syncState: 'ready', retryAt: null })
  registerBots.mockRejectedValueOnce(new TypeError('fetch failed'))
  await vi.advanceTimersByTimeAsync(25_000)
  expect(directory.snapshot()).toMatchObject({ failure: 'network', retryAt: Date.now() + 1_000 })
})

it('does not contact the server from recover() while signed out', async () => {
  const { directory, registerBots } = setup({ isSignedIn: () => false, getAccountId: () => null })
  await directory.recover()
  expect(registerBots).not.toHaveBeenCalled()
  expect(directory.snapshot()).toMatchObject({ syncState: 'idle', retryAt: null })
})

it('keeps a blocked failure off the fast schedule until a sign-in clears it', async () => {
  vi.useFakeTimers()
  const { directory, registerBots } = setup({ keepaliveMs: 1_000, retryMs: 10 })
  registerBots.mockRejectedValueOnce(new ChatRequestError(401, 'UNAUTHORIZED', null, false, null))
  await directory.onSignedIn()
  expect(directory.snapshot()).toMatchObject({
    syncState: 'failed',
    failure: 'auth',
    blockedBy: 'sign-in',
    retryAt: Date.now() + 1_000
  })
  await vi.advanceTimersByTimeAsync(500)
  expect(registerBots).toHaveBeenCalledTimes(1)
  await directory.onSignedIn()
  expect(directory.snapshot()).toMatchObject({
    syncState: 'ready',
    blockedBy: null,
    registeredLocalIds: [bot.id],
    retryAt: null
  })
})

it('drops a scheduled retry on sign-out so it never runs for the next account', async () => {
  vi.useFakeTimers()
  const { directory, registerBots } = setup()
  registerBots.mockRejectedValueOnce(new TypeError('fetch failed'))
  await directory.onSignedIn()
  expect(directory.snapshot().retryAt).not.toBeNull()
  directory.onSignedOut()
  expect(directory.snapshot()).toMatchObject({ syncState: 'idle', retryAt: null })
  await vi.advanceTimersByTimeAsync(120_000)
  expect(registerBots).toHaveBeenCalledTimes(1)
})
