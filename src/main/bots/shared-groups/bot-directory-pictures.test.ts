import { createHash } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { uploadAvatar } from '../../../shared/bot-avatar'
import { AccountIdSchema } from '../../../shared/conversations/people'
import type { RegisterBotPayload } from '../../people/chat/chat-sync-agent-run-routes'
import { ChatRequestError } from '../../people/chat/chat-sync-client'
import { makeTestBot } from '../bot.test-fixture'
import type { SharedBotPicture } from '../bot-shared-picture'
import { BotDirectorySync, type BotDirectorySyncDeps } from './bot-directory-sync'
import { BotHostRegistration } from './bot-host-registration'

const account = AccountIdSchema.parse('acct_testpictures')
const takes = { max_data_url_bytes: 65_536, max_request_bytes: 1_048_576 }
const KEEPALIVE_MS = 25_000

function photoOf(text: string): Extract<SharedBotPicture, { kind: 'picture' }> {
  const dataUrl = `data:image/png;base64,${Buffer.from(text).toString('base64')}`
  return { kind: 'picture', dataUrl, digest: createHash('sha256').update(dataUrl).digest('hex') }
}

/** A stand-in server that stores what each entry sends, as the contract does, and answers with the
 *  reference to a stored picture. `takes` null plays a server that takes no pictures. */
function server(capability: typeof takes | null = takes) {
  const stored = new Map<string, string | null>()
  const answer = (entries: readonly RegisterBotPayload[]) =>
    entries.map((entry) => {
      const asset = entry.avatar_descriptor.uploaded_asset
      const digest = asset?.startsWith('data:')
        ? createHash('sha256').update(asset).digest('hex')
        : asset?.startsWith('knotport-picture:') && stored.get(entry.bot_id) === asset.slice(17)
          ? asset.slice(17)
          : null
      stored.set(entry.bot_id, capability ? digest : null)
      const kept = capability && digest ? `knotport-picture:${digest}` : null
      return {
        ...entry,
        avatar_descriptor: kept
          ? { ...entry.avatar_descriptor, uploaded_asset: kept }
          : asset?.startsWith('knotport-drawing:')
            ? entry.avatar_descriptor
            : { ...entry.avatar_descriptor, source: 'generated', uploaded_asset: null },
        owner_account_id: account,
        host_online: true,
        updated_at: '2026-01-01T00:00:00Z'
      }
    })
  const registerBots = vi.fn<BotDirectorySyncDeps['registerBots']>(async (_, request) => ({
    bots: answer(request.bots),
    ...(capability ? { bot_pictures: capability } : {})
  }))
  return { registerBots, answer }
}

const instances: BotDirectorySync[] = []
function setup(
  bots: ReturnType<typeof makeTestBot>[],
  pictures: () => ReadonlyMap<string, SharedBotPicture>,
  overrides: Partial<BotDirectorySyncDeps> = {}
) {
  const directory = new BotDirectorySync({
    getAccountId: () => account,
    isSignedIn: () => true,
    withAuth: async (call) => ({
      status: 'ok',
      value: await call({ baseUrl: 'https://example.test', accessToken: 'synthetic-session' })
    }),
    listBots: () => bots,
    sharedPictures: async () => pictures(),
    registerBots: server().registerBots,
    keepaliveMs: KEEPALIVE_MS,
    ...overrides
  })
  instances.push(directory)
  return directory
}

afterEach(() => {
  for (const directory of instances.splice(0)) {
    directory.dispose()
  }
  vi.useRealTimers()
})

const photoBot = makeTestBot({ id: 'photo-bot', avatar: uploadAvatar('0123456789abcdef') })
const assetsOf = (calls: {
  mock: { calls: [unknown, { bots: readonly RegisterBotPayload[] }][] }
}) =>
  calls.mock.calls.map(([, request]) =>
    request.bots.map((entry) => entry.avatar_descriptor.uploaded_asset)
  )

it('keeps the face on a server that does not take pictures, with no extra pass', async () => {
  vi.useFakeTimers()
  const { registerBots } = server(null)
  const photo = photoOf('photo')
  const directory = setup([photoBot], () => new Map([[photoBot.id, photo]]), { registerBots })

  await directory.onSignedIn()
  await vi.advanceTimersByTimeAsync(1_000)
  expect(assetsOf(registerBots)).toEqual([[null]])
  expect(registerBots.mock.calls[0]?.[1].bots[0]?.avatar_descriptor.source).toBe('generated')
  await vi.advanceTimersByTimeAsync(KEEPALIVE_MS)
  expect(assetsOf(registerBots)).toEqual([[null], [null]])
})

it('sends a picture once the server takes them, then only the reference to its copy', async () => {
  vi.useFakeTimers()
  const { registerBots } = server()
  const photo = photoOf('photo')
  const directory = setup([photoBot], () => new Map([[photoBot.id, photo]]), { registerBots })

  // The first pass of a run learns that this server takes pictures, and the next one follows at once.
  await directory.onSignedIn()
  await vi.advanceTimersByTimeAsync(1_000)
  expect(assetsOf(registerBots)).toEqual([[null], [photo.dataUrl]])
  expect(registerBots.mock.calls[1]?.[1].bots[0]?.avatar_descriptor).toMatchObject({
    source: 'uploaded',
    seed: expect.any(String)
  })
  expect(directory.snapshot().syncState).toBe('ready')

  await vi.advanceTimersByTimeAsync(KEEPALIVE_MS)
  expect(assetsOf(registerBots)[2]).toEqual([`knotport-picture:${photo.digest}`])
})

it('sends a changed picture, and the face once the owner removes it', async () => {
  vi.useFakeTimers()
  const { registerBots } = server()
  let current: ReadonlyMap<string, SharedBotPicture> = new Map([[photoBot.id, photoOf('one')]])
  const directory = setup([photoBot], () => current, { registerBots, debounceMs: 10 })
  await directory.onSignedIn()
  await vi.advanceTimersByTimeAsync(1_000)

  current = new Map([[photoBot.id, photoOf('two')]])
  directory.scheduleSync()
  await vi.advanceTimersByTimeAsync(100)
  expect(assetsOf(registerBots).at(-1)).toEqual([photoOf('two').dataUrl])

  current = new Map()
  directory.scheduleSync()
  await vi.advanceTimersByTimeAsync(100)
  expect(assetsOf(registerBots).at(-1)).toEqual([null])
  expect(registerBots.mock.calls.at(-1)?.[1].bots[0]?.avatar_descriptor.source).toBe('generated')
})

it('keeps each request within the budget the server gives', async () => {
  vi.useFakeTimers()
  const first = photoOf('first picture')
  const second = photoOf('other picture')
  const { registerBots } = server({ ...takes, max_request_bytes: first.dataUrl.length + 10 })
  const bots = [
    photoBot,
    makeTestBot({ id: 'second-bot', avatar: uploadAvatar('fedcba9876543210') })
  ]
  const directory = setup(
    bots,
    () =>
      new Map([
        [bots[0]!.id, first],
        [bots[1]!.id, second]
      ]),
    { registerBots }
  )

  await directory.onSignedIn()
  await vi.advanceTimersByTimeAsync(2_000)
  expect(assetsOf(registerBots)).toEqual([
    [null, null],
    [first.dataUrl, null],
    [`knotport-picture:${first.digest}`, second.dataUrl]
  ])
})

it('stops sending a picture the server refuses as invalid and keeps routing the bot', async () => {
  vi.useFakeTimers()
  const { registerBots } = server()
  const plain = registerBots.getMockImplementation()!
  registerBots.mockImplementation(async (auth, request) => {
    if (request.bots.some((entry) => entry.avatar_descriptor.uploaded_asset?.startsWith('data:'))) {
      throw new ChatRequestError(400, 'INVALID_REQUEST', null, false, null)
    }
    return plain(auth, request)
  })
  const photo = photoOf('photo')
  const directory = setup([photoBot], () => new Map([[photoBot.id, photo]]), { registerBots })

  await directory.onSignedIn()
  await vi.advanceTimersByTimeAsync(10_000)
  expect(assetsOf(registerBots).slice(0, 3)).toEqual([[null], [photo.dataUrl], [null]])
  expect(directory.snapshot().syncState).toBe('ready')
  await vi.advanceTimersByTimeAsync(KEEPALIVE_MS * 2)
  expect(
    assetsOf(registerBots)
      .flat()
      .filter((asset) => asset !== null)
  ).toEqual([photo.dataUrl])
})

it('sends pictures through the signed host sync when its answer says it takes them', async () => {
  vi.useFakeTimers()
  const registration = new BotHostRegistration(
    { requestBotHostChallenge: vi.fn(), applyBotHostOperation: vi.fn() },
    () => {
      throw new Error('Unexpected live signing')
    }
  )
  const { answer } = server()
  const sync = vi.spyOn(registration, 'sync').mockImplementation(async (_, __, request) => ({
    bots: answer(request.bots),
    refused_bot_ids: [],
    bot_pictures: takes
  }))
  const photo = photoOf('photo')
  const directory = setup([photoBot], () => new Map([[photoBot.id, photo]]), {
    hostRegistration: registration
  })

  await directory.onSignedIn()
  await vi.advanceTimersByTimeAsync(1_000)
  expect(
    sync.mock.calls.map(([, , request]) => request.bots[0]?.avatar_descriptor.uploaded_asset)
  ).toEqual([null, photo.dataUrl])
})
