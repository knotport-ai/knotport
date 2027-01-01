import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTestBot } from '../../shared/bots/bot.test-fixture'
import type { ConnectorAccessRequest } from '../../shared/connector-bot-access-contract'
import { alertOfNotice } from '../attention/alert-of'
import type { OwnerNotice } from '../runtime/push/notifications/owner-notice'
import type { AlertFate } from '../runtime/push/notifications/runtime-mobile-notification-controller'
import {
  botAccessSeenFile,
  createBotAccessRequestWatch,
  type BotAccessWatchDeps
} from './bot-access-request-watch'

/** What the cloud lists, unless it is out of reach. An answer is on its way for as long as `way` takes. */
const cloud = vi.hoisted(
  (): {
    waiting: ConnectorAccessRequest[]
    error: null | 'signed_out' | 'unreachable'
    way: Promise<void> | undefined
  } => ({ waiting: [], error: null, way: undefined })
)
vi.mock('./bot-access-host', () => ({
  listHostAccessRequests: async () => {
    const answer = cloud.error
      ? { ok: false, error: cloud.error }
      : { ok: true, value: [...cloud.waiting] }
    await cloud.way
    return answer
  }
}))
vi.mock('../../shared/bot-types', async (original) => ({
  ...(await original<object>()),
  botHasConnector: () => true
}))

const NOW = Date.UTC(2026, 1, 18, 12)
const MINUTE = 60_000

let folder: string
let notices: OwnerNotice[]
let notify: (notice: OwnerNotice) => Promise<AlertFate>
/** Requests that alerts were let go of for, among those asked about. */
let settled: string[]
const ASKED_ABOUT = ['request-1', 'request-2']

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'access-watch-'))
  notices = []
  settled = []
  notify = async (notice) => {
    notices.push(notice)
    return 'sent'
  }
  botAccessSeenFile(folder).write({ through: NOW - MINUTE, recent: [] })
})
afterEach(() => {
  cloud.waiting = []
  cloud.error = null
  cloud.way = undefined
  rmSync(folder, { recursive: true, force: true })
  vi.restoreAllMocks()
})

/** A start of the app, over what the last one left on disk. */
const start = (over: Partial<BotAccessWatchDeps> = {}) =>
  createBotAccessRequestWatch({
    bots: () => [makeTestBot({ id: 'docs', name: 'Docs' })],
    cloud: () => null,
    updateBot: () => Promise.reject(new Error('nothing is granted here')),
    botsEnabled: () => true,
    notify: (notice) => notify(notice),
    changed: () => undefined,
    settled: (isSettled) => settled.push(...ASKED_ABOUT.filter(isSettled)),
    seen: botAccessSeenFile(folder),
    now: () => NOW,
    ...over
  })

const asks = (requestId = 'request-1'): ConnectorAccessRequest => ({
  requestId,
  botId: 'docs',
  source: 'slack',
  workspaceId: 'team',
  workspaceName: 'Acme',
  requester: { id: 'person', name: 'Kim', handle: 'kim', detail: '' },
  createdAt: NOW,
  expiresAt: NOW + 20 * MINUTE
})
const owed = (): unknown => botAccessSeenFile(folder).read()?.owed

it('tells the owner’s phone who asks and by when they need an answer, as work that stands still', async () => {
  const request = asks()
  cloud.waiting.push(request)
  await start().tick()
  expect(notices).toHaveLength(1)
  expect(alertOfNotice(notices[0]!)).toMatchObject({
    id: 'bot-access-request:request-1',
    title: 'Kim asked to use Docs',
    category: 'approvals',
    blocking: 'hard',
    deadlineAt: request.expiresAt,
    to: { desktop: false, phone: true }
  })
})

describe('a request is announced until its owner has it, or will', () => {
  it.each([
    ['went out', 'sent'],
    ['waits on disk', 'held'],
    ['has nobody to go to', 'none']
  ] as const)('once when its notice %s, over a restart too', async (_, fate) => {
    notify = async (notice) => {
      notices.push(notice)
      return fate
    }
    cloud.waiting.push(asks())
    const watch = start()
    await watch.tick()
    await watch.tick()
    await start().tick()
    expect(notices).toHaveLength(1)
    expect(owed()).toEqual([])
  })

  it.each([
    ['no push of it was taken', async () => 'failed' as const],
    ['announcing it broke', () => Promise.reject(new Error('No store'))]
  ])('again with each read while %s, and only that one', async (_, fails) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    notify = async (notice) => {
      notices.push(notice)
      return notice.id.endsWith('request-1') ? fails() : 'sent'
    }
    cloud.waiting.push(asks(), asks('request-2'))
    const watch = start()
    await watch.tick()
    expect(owed()).toEqual(['request-1'])
    await watch.tick()
    await start().tick()
    const ids = notices.map(({ id }) => id)
    expect(ids).toEqual(['1', '2', '1', '1'].map((id) => `bot-access-request:request-${id}`))
    notify = async () => 'sent'
    await start().tick()
    expect(owed()).toEqual([])
  })

  it('again after a stop before it was known to be safe', async () => {
    let marked: unknown
    notify = (notice) => {
      notices.push(notice)
      marked = owed()
      return new Promise(() => undefined)
    }
    const watch = start()
    await watch.tick()
    cloud.waiting.push(asks())
    void watch.tick()
    await vi.waitFor(() => expect(notices).toHaveLength(1))
    // It was known to be owed before anything was sent.
    expect(marked).toEqual(['request-1'])
    notify = async (notice) => {
      notices.push(notice)
      return 'held'
    }
    await start().tick()
    await start().tick()
    expect(notices).toHaveLength(2)
  })

  it('no more once it was answered or ran out', async () => {
    notify = async (notice) => {
      notices.push(notice)
      return 'failed'
    }
    cloud.waiting.push(asks())
    const watch = start()
    await watch.tick()
    cloud.waiting = []
    await watch.tick()
    await start().tick()
    expect(notices).toHaveLength(1)
  })

  it('and not for want of a word on it in a record from before there was one', async () => {
    const path = join(folder, 'bot-access-requests-seen.json')
    const before = { through: NOW, recent: [['request-1', NOW]] }
    writeFileSync(path, JSON.stringify(before))
    cloud.waiting.push(asks())
    await start().tick()
    expect(notices).toEqual([])
    // An earlier version reads what this one wrote.
    cloud.waiting.push(asks('request-2'))
    await start().tick()
    expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({
      through: NOW,
      recent: expect.arrayContaining([
        ['request-1', NOW],
        ['request-2', NOW]
      ])
    })
  })
})

describe('what is known of a request', () => {
  it('lets go of its alert as soon as a read lists it no more', async () => {
    cloud.waiting.push(asks(), asks('request-2'))
    const watch = start()
    await watch.tick()
    expect(settled).toEqual([])
    expect(ASKED_ABOUT.map(watch.waits)).toEqual([true, true])
    cloud.waiting.pop()
    await watch.tick()
    expect(settled).toEqual(['request-2'])
    expect(ASKED_ABOUT.map(watch.waits)).toEqual([true, false])
  })

  it('lets go of it at once when it is answered here, before the cloud says so', async () => {
    cloud.waiting.push(asks(), asks('request-2'))
    const watch = start()
    await watch.tick()
    const read = watch.answered('request-1')
    expect(settled).toEqual(['request-1'])
    expect(ASKED_ABOUT.map(watch.waits)).toEqual([false, true])
    await read
  })

  it.each(['signed_out', 'unreachable'] as const)(
    'keeps every alert while the cloud can’t tell: %s',
    async (error) => {
      const watch = start()
      expect(watch.waits('request-1')).toBe(true)
      cloud.waiting.push(asks())
      await watch.tick()
      cloud.error = error
      await watch.tick()
      expect(settled).toEqual(['request-2'])
      expect(watch.waits('request-1')).toBe(true)
    }
  )
})

describe('asking whether one still waits, right before its owner is told', () => {
  /** What the cloud says from now on is on its way until this is called. */
  const holdsUp = (): (() => void) => {
    let arrive = (): void => {}
    cloud.way = new Promise((resolve) => (arrive = resolve))
    return arrive
  }

  it('waits for no push of another one that is on its way', async () => {
    notify = (notice) => {
      notices.push(notice)
      return new Promise(() => undefined)
    }
    cloud.waiting.push(asks(), asks('request-2'))
    const watch = start()
    void watch.tick()
    await vi.waitFor(() => expect(notices).toHaveLength(2))
    expect(watch.waits('request-1')).toBe(true)
    cloud.waiting.shift()
    settled = []
    expect(await watch.check()).toBe(true)
    expect([watch.waits('request-1'), watch.waits('request-2')]).toEqual([false, true])
    expect(settled).toEqual(['request-1'])
  })

  it('leaves a new one to the next read, which announces it', async () => {
    const watch = start()
    await watch.tick()
    cloud.waiting.push(asks())
    expect(await watch.check()).toBe(true)
    expect(watch.waits('request-1')).toBe(true)
    expect(notices).toEqual([])
    await watch.tick()
    expect(notices).toHaveLength(1)
  })

  it('counts over an answer to what was asked before it', async () => {
    cloud.waiting.push(asks(), asks('request-2'))
    const watch = start()
    const arrive = holdsUp()
    const reading = watch.tick()
    cloud.way = undefined
    cloud.waiting.shift()
    await watch.check()
    arrive()
    await reading
    expect(watch.waits('request-1')).toBe(false)
    expect(notices.map(({ id }) => id)).toEqual(['bot-access-request:request-2'])
  })

  it('says when the cloud can’t tell, and keeps to what it said last', async () => {
    cloud.waiting.push(asks())
    const watch = start()
    await watch.tick()
    cloud.error = 'unreachable'
    expect(await watch.check()).toBe(false)
    expect([watch.waits('request-1'), watch.waits('request-2')]).toEqual([true, false])
  })

  it('asks nothing for a computer whose bots are off', async () => {
    cloud.error = 'unreachable'
    expect(await start({ botsEnabled: () => false }).check()).toBe(true)
  })

  it('does not bring back one that was answered here in the meantime', async () => {
    cloud.waiting.push(asks())
    const watch = start()
    await watch.tick()
    const arrive = holdsUp()
    const checking = watch.check()
    const arriveAfterIt = holdsUp()
    cloud.waiting.pop()
    const answered = watch.answered('request-1')
    arrive()
    await checking
    expect(watch.waits('request-1')).toBe(false)
    arriveAfterIt()
    await answered
    expect(watch.waits('request-1')).toBe(false)
  })
})
