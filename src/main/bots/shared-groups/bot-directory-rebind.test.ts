import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parseBotHostReclaim, parseBotHostSync } from '../../../shared/conversations/bot-host-wire'
import { AccountIdSchema } from '../../../shared/conversations/people'
import { setActiveSink } from '../../observability/tracer'
import { ChatRequestError } from '../../people/chat/chat-sync-client'
import { OwnerCommandSigningKeyError } from '../../security/owner-command-signer-storage'
import { makeTestBot } from '../bot.test-fixture'
import { BotDirectorySync, type BotDirectorySyncDeps } from './bot-directory-sync'
import { BotHostRegistration } from './bot-host-registration'

const account = AccountIdSchema.parse('acct_rebind')
const HOST = 'H'.repeat(43)
const BASE_URL = 'https://cloud.example.test'
const NOW = Date.parse('2026-01-01T00:00:00Z')
const bots = [makeTestBot({ id: 'bot-a' }), makeTestBot({ id: 'bot-b' })]

type Reason = 'other_host_offline' | 'other_host_online' | 'other_account' | 'retired'

let directory: BotDirectorySync | undefined
beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  directory?.dispose()
  setActiveSink(null)
  vi.restoreAllMocks()
})

/** A cloud that refuses `refusals` until it is asked to reclaim the offline ones. */
function setup(refusals: Record<string, Reason>, overrides: Partial<BotDirectorySyncDeps> = {}) {
  const cloud: {
    refusals: Record<string, Reason>
    details: boolean
    signInNeeded: boolean
    reclaimError: Error | null
  } = {
    refusals: { ...refusals },
    details: true,
    signInNeeded: false,
    reclaimError: null
  }
  const challenges: unknown[] = []
  const operations: { path: string; payload: unknown }[] = []
  const host = new BotHostRegistration(
    {
      requestBotHostChallenge: async (_, body) => {
        challenges.push(body)
        if (cloud.signInNeeded) {
          throw new ChatRequestError(403, 'BOT_HOST_MISMATCH', null, false, null)
        }
        return {
          account_id: account,
          audience: BASE_URL,
          device_id: 'device_rebind',
          host_key_id: body.host_key_id,
          challenge_id: '0c058d3e-6e43-4534-842f-e17198c319b8',
          representation_epoch: '1',
          expires_at: '2026-01-01T00:01:00Z',
          nonce: 'D'.repeat(43)
        }
      },
      applyBotHostOperation: async (_, operation, envelope) => {
        const payload: unknown = JSON.parse(envelope.payload)
        operations.push({ path: `/v1/cloud/bots/host/${operation}`, payload })
        if (operation === 'reclaim') {
          if (cloud.reclaimError) {
            throw cloud.reclaimError
          }
          const reclaimed = Object.keys(cloud.refusals).filter(
            (id) => cloud.refusals[id] === 'other_host_offline'
          )
          for (const id of reclaimed) {
            delete cloud.refusals[id]
          }
          return { reclaimed_bot_ids: reclaimed, refused_bots: [] }
        }
        const refused = Object.entries(cloud.refusals)
        return {
          bots: bots
            .filter((bot) => !cloud.refusals[bot.id])
            .map((bot) => ({
              bot_id: bot.id,
              owner_account_id: account,
              display_name: bot.name,
              avatar_descriptor: { source: 'generated', style: 'gaze-3d', seed: 'test' },
              agent_kind: bot.agent,
              access_scope: 'participant_conversations',
              host_online: true,
              updated_at: '2026-01-01T00:00:00Z'
            })),
          refused_bot_ids: refused.map(([id]) => id),
          ...(cloud.details
            ? {
                refused_bots: refused.map(([bot_id, reason]) => ({
                  bot_id,
                  reason,
                  owner_host_online: reason === 'other_host_online',
                  owner_host_last_seen_at: null
                }))
              }
            : {})
        }
      }
    },
    () => ({
      ensurePersisted: async () => {},
      getOrCreateBotHostKeyId: () => HOST,
      canonicalBotHostKeyId: () => null,
      signBotHostOperation: (_operation, challenge, payload) => ({
        challenge_id: challenge.challenge_id,
        payload,
        signature: 'signed'
      })
    }),
    () => NOW
  )
  directory = new BotDirectorySync({
    listBots: () => bots,
    getAccountId: () => account,
    isSignedIn: () => true,
    withAuth: async (call) => ({
      status: 'ok',
      value: await call({ baseUrl: BASE_URL, accessToken: 'synthetic-session' })
    }),
    registerBots: vi.fn(async () => ({ bots: [] })),
    hostRegistration: host,
    ...overrides
  })
  const reclaims = () => operations.filter(({ path }) => path === '/v1/cloud/bots/host/reclaim')
  return { cloud, challenges, directory, operations, reclaims }
}

it('moves offline bots here on request and clears the refusal in the same pass', async () => {
  const { challenges, directory, operations, reclaims } = setup({
    'bot-a': 'other_host_offline'
  })
  await directory.onSignedIn()
  expect(directory.snapshot()).toMatchObject({
    blockedBy: 'host',
    registeredLocalIds: ['bot-b'],
    refusedBots: [{ botId: 'bot-a', reason: 'other_host_offline' }]
  })
  // Ordinary passes only report. Moving a bot is always the owner's decision.
  await directory.syncNow()
  expect(reclaims()).toEqual([])

  operations.length = 0
  expect(await directory.rebind(false)).toBe(true)
  expect(operations.map(({ path }) => path.split('/').at(-1))).toEqual(['sync', 'reclaim', 'sync'])
  expect(challenges).toContainEqual({ operation: 'reclaim', host_key_id: HOST })
  expect(reclaims()[0]?.payload).toEqual({ bot_ids: ['bot-a'] })
  expect(directory.snapshot()).toMatchObject({
    syncState: 'ready',
    blockedBy: null,
    registeredLocalIds: ['bot-a', 'bot-b']
  })
  expect(directory.snapshot().refusedBots).toBeUndefined()
})

it('asks for only the offline bots and leaves one that is running elsewhere', async () => {
  const { directory, reclaims } = setup({
    'bot-a': 'other_host_offline',
    'bot-b': 'other_host_online'
  })
  await directory.onSignedIn()
  expect(await directory.rebind(false)).toBe(true)
  expect(reclaims().map(({ payload }) => payload)).toEqual([{ bot_ids: ['bot-a'] }])
  expect(directory.snapshot().refusedBots).toEqual([
    { botId: 'bot-b', reason: 'other_host_online' }
  ])
  expect(await directory.rebind(false)).toBe(true)
  expect(reclaims()).toHaveLength(1)
})

it('reports a failed move, keeps the action available and does not repeat it by itself', async () => {
  const { cloud, directory, reclaims } = setup({ 'bot-a': 'other_host_offline' })
  cloud.reclaimError = new ChatRequestError(503, 'BOT_HOST_UNAVAILABLE', null, true, null)
  await directory.onSignedIn()
  expect(await directory.rebind(false)).toBe(false)
  expect(directory.snapshot().refusedBots).toEqual([
    { botId: 'bot-a', reason: 'other_host_offline' }
  ])
  await directory.syncNow()
  expect(reclaims()).toHaveLength(1)
})

it('finishes a confirmed move after the sign-in a new key needs', async () => {
  let unreadable = true
  const replaceUnreadableKey = vi.fn(async () => {
    unreadable = false
  })
  const { cloud, directory, reclaims } = setup(
    { 'bot-a': 'other_host_offline', 'bot-b': 'other_host_offline' },
    {
      replaceUnreadableKey,
      withAuth: async (call) => {
        if (unreadable) {
          throw new OwnerCommandSigningKeyError('unreadable', { code: 'unseal_failed' })
        }
        return {
          status: 'ok',
          value: await call({ baseUrl: BASE_URL, accessToken: 'synthetic-session' })
        }
      }
    }
  )
  cloud.signInNeeded = true
  await directory.onSignedIn()
  expect(directory.snapshot()).toMatchObject({
    failure: 'signing_key_unavailable',
    retryAt: null,
    signingKeyReplaceable: true
  })
  // Moving bots does not by itself permit a new key.
  expect(await directory.rebind(false)).toBe(false)
  expect(replaceUnreadableKey).not.toHaveBeenCalled()

  expect(await directory.rebind(true)).toBe(true)
  expect(directory.snapshot().failure).toBe('activation_required')
  cloud.signInNeeded = false
  directory.onSignedOut()
  await directory.onSignedIn()
  expect(reclaims()).toHaveLength(1)
  expect(directory.snapshot()).toMatchObject({
    syncState: 'ready',
    registeredLocalIds: ['bot-a', 'bot-b']
  })
})

it('does not offer a new key while the keychain itself is unavailable', async () => {
  const { directory } = setup(
    {},
    {
      withAuth: async () => {
        throw new OwnerCommandSigningKeyError('locked', { code: 'secret_store_unavailable' })
      }
    }
  )
  await directory.onSignedIn()
  expect(directory.snapshot().failure).toBe('signing_key_unavailable')
  expect(directory.snapshot().signingKeyReplaceable).toBeUndefined()
})

it('traces each refused bot with its reason on every pass', async () => {
  const { directory } = setup({ 'bot-a': 'other_host_offline', 'bot-b': 'retired' })
  const spans: unknown[] = []
  setActiveSink({ push: (span) => spans.push(span), flush() {}, close() {} })
  await directory.onSignedIn()
  await directory.syncNow()
  const refused = {
    attributes: expect.objectContaining({
      refusedBotIds: ['bot-a', 'bot-b'],
      refusedBots: ['bot-a:other_host_offline', 'bot-b:retired']
    })
  }
  expect(spans.filter((span) => JSON.stringify(span).includes('refusedBots'))).toEqual([
    expect.objectContaining(refused),
    expect.objectContaining(refused)
  ])
})

it('keeps the plain refusal for a server that sends only ids', async () => {
  const { cloud, directory, reclaims } = setup({ 'bot-a': 'other_host_offline' })
  cloud.details = false
  await directory.onSignedIn()
  expect(directory.snapshot()).toMatchObject({ blockedBy: 'host', failure: 'host_mismatch' })
  expect(directory.snapshot().refusedBots).toBeUndefined()
  expect(await directory.rebind(false)).toBe(false)
  expect(reclaims()).toEqual([])
})

it('reads the reclaim response, including a host that came back', () => {
  const refused = {
    bot_id: 'bot-b',
    reason: 'other_host_online',
    owner_host_online: true,
    owner_host_last_seen_at: '2026-12-22T16:10:00.123456Z'
  }
  const response = { reclaimed_bot_ids: ['bot-a'], refused_bots: [refused] }
  expect(parseBotHostReclaim(response)).toEqual(response)
  const notFound = { ...refused, reason: 'not_found', owner_host_online: null }
  expect(
    parseBotHostReclaim({
      reclaimed_bot_ids: [],
      refused_bots: [{ ...notFound, owner_host_last_seen_at: null }]
    }).refused_bots[0]?.reason
  ).toBe('not_found')
})

it('reads refusal details without letting them break a sync', () => {
  const parse = (refused_bots: unknown) =>
    parseBotHostSync({ bots: [], refused_bot_ids: ['bot-a'], refused_bots }).refused_bots
  expect(
    parse([
      {
        bot_id: 'bot-a',
        reason: 'other_host_offline',
        owner_host_online: false,
        owner_host_last_seen_at: '2027-01-15T08:00:00Z'
      }
    ])
  ).toMatchObject([{ bot_id: 'bot-a', reason: 'other_host_offline' }])
  expect(parse([{ bot_id: 'bot-a', reason: 'something_new' }])).toMatchObject([
    { reason: 'not_reclaimable' }
  ])
  expect(parse('unexpected')).toBeUndefined()
  expect(parse(undefined)).toBeUndefined()
})
