import { afterEach, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  appleReady,
  appleResult,
  AppleOperation,
  appleSourceOf,
  type AppleAuthorization,
  type AppleJob
} from '../../shared/bots/apple-events'
import { ContextIndexDb } from '../context-adapters/context-index-db'
import { AppleBroker, authorization, supportsEventKit } from './apple-broker'
import { appleGrantTable } from './apple-grant-table'
import { SelectedFolders } from './selected-folders'

const dirs: string[] = []
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})
async function desktop(initial: AppleAuthorization = 'fullAccess') {
  const receipts = await mkdtemp(join(tmpdir(), 'eventkit-test-'))
  dirs.push(receipts)
  const state = { authorization: initial }
  const native = {
    getAuthorizationStatus: vi.fn(async () => state.authorization),
    requestFullAccess: vi.fn(async () => state.authorization),
    perform: vi.fn(async () => ({ id: 'event' }))
  }
  const deps = {
    receipts,
    native,
    review: vi.fn(async () => true),
    settings: vi.fn(async () => {})
  }
  return { broker: new AppleBroker(deps), deps, native, state }
}
const card = { botId: 'b', source: 'apple-calendar' } as const
const connect = { ...card, action: 'connect' } as const
const disconnect = { ...card, action: 'disconnect' } as const
const current = async () => {}
const active = () => true
const dates = { start: '2026-01-01T10:00:00Z', end: '2026-01-02T10:00:00Z', timeZone: 'UTC' }
const event = {
  action: 'createEvent',
  ...dates,
  calendarId: 'work',
  title: 'Review',
  idempotencyKey: 'abc',
  scope: 'this'
} as const
const job: AppleJob = { ...card, botName: 'Ada', operation: event }

it.each(['darwin', 'linux', 'win32'])('gates %s by platform and OS release', (platform) => {
  expect(supportsEventKit(platform, '22.6.0')).toBe(false)
  expect(supportsEventKit(platform, '23.0.0')).toBe(platform === 'darwin')
  expect(supportsEventKit(platform, 'unknown')).toBe(false)
})
it.each([
  'notDetermined',
  'fullAccess',
  'writeOnly',
  'denied',
  'restricted',
  'unsupported'
] as const)('rechecks %s and fails closed without readable access', async (state) => {
  expect(authorization(state)).toBe(state)
  expect(authorization('future')).toBe('unsupported')
  const { broker, native } = await desktop(state)
  const status = await broker.access(connect, active)
  expect(appleReady(status)).toBe(state === 'fullAccess')
  expect(native.requestFullAccess).toHaveBeenCalledTimes(
    state === 'notDetermined' || state === 'writeOnly' ? 1 : 0
  )
  if (state !== 'fullAccess') {
    await expect(broker.run(job, current)).rejects.toThrow()
    expect(native.perform).not.toHaveBeenCalled()
  }
})
it('requires a foreground decision and checks the OS again after the callback', async () => {
  const { broker, native } = await desktop('notDetermined')
  await broker.status(card)
  await expect(broker.access(connect, () => false)).rejects.toThrow()
  await expect(
    broker.access(connect, vi.fn().mockReturnValueOnce(true).mockReturnValue(false))
  ).rejects.toThrow()
  expect(native.requestFullAccess).not.toHaveBeenCalled()
  native.requestFullAccess.mockResolvedValue('fullAccess')
  expect((await broker.access(connect, active)).granted).toBe(false)
  expect(native.requestFullAccess).toHaveBeenCalledWith('calendar')
})
it('rejects an ungranted bot and stops returning data after disconnect or OS revocation', async () => {
  const { broker, native, state } = await desktop()
  const read: AppleJob = { ...job, operation: { action: 'listCalendars' } }
  await broker.access(connect, active)
  await expect(broker.run({ ...read, botId: 'other' }, current)).rejects.toThrow()
  state.authorization = 'writeOnly'
  await expect(broker.run(read, current)).rejects.toThrow()
  state.authorization = 'fullAccess'
  await broker.run(read, current)
  await broker.access(disconnect, active)
  await expect(broker.run(read, current)).rejects.toThrow()
  expect(native.perform).toHaveBeenCalledTimes(1)
})
it('reviews once, claims before saving and remembers retries across a broker restart', async () => {
  const { broker, native, deps } = await desktop()
  await broker.access(connect, active)
  await Promise.all([broker.run(job, current), broker.run(job, current)])
  const second = new AppleBroker(deps)
  await second.access(connect, active)
  await expect(second.run(job, current)).resolves.toEqual({ alreadyApplied: true })
  await expect(
    second.run({ ...job, operation: { ...event, title: 'Other' } }, current)
  ).rejects.toThrow()
  expect(deps.review).toHaveBeenCalledTimes(1)
  expect(native.perform).toHaveBeenCalledTimes(2)
  expect(native.perform).toHaveBeenLastCalledWith('calendar', event, { id: 'event' })
})
it('asks no second time for a write the owner approved', async () => {
  const { broker, native, deps } = await desktop()
  await broker.access(connect, active)
  await broker.run({ ...job, ownerApproved: true }, current)
  expect(deps.review).not.toHaveBeenCalled()
  expect(native.perform).toHaveBeenLastCalledWith('calendar', event, { id: 'event' })
})
it('never commits after cancellation or revocation during review', async () => {
  const { broker, native, deps } = await desktop()
  await broker.access(connect, active)
  deps.review.mockResolvedValueOnce(false)
  await expect(broker.run(job, current)).rejects.toThrow('canceled')
  deps.review.mockImplementationOnce(async () => {
    await broker.access(disconnect, active)
    return true
  })
  await expect(broker.run(job, current)).rejects.toThrow()
  expect(native.perform).toHaveBeenCalledTimes(2)
})
it('validates bounded event windows and reminder list filters and excludes permission calls', () => {
  const read = { ...dates, action: 'listEvents', calendarId: 'work' }
  expect(AppleOperation.parse(read)).toMatchObject({ limit: 50 })
  const list = { action: 'listReminders', calendarId: 'home', completed: false, limit: 15 }
  expect(appleSourceOf(AppleOperation.parse(list))).toBe('apple-reminders')
  for (const input of [
    { ...read, end: '2027-05-08T01:00:00Z' },
    { ...read, timeZone: 'bogus' },
    { ...read, timeZone: undefined },
    { ...list, limit: 101 },
    { ...list, completed: undefined },
    { ...list, calendarId: '' },
    { ...event, scope: 'all' },
    { ...event, idempotencyKey: '' },
    { action: 'requestFullAccess' }
  ]) {
    expect(AppleOperation.safeParse(input).success).toBe(false)
  }
})
it.each(['createReminder', 'updateReminder', 'completeReminder'] as const)(
  'requires explicit scope and approval for %s',
  async (action) => {
    const { broker, native, deps } = await desktop()
    const source = 'apple-reminders'
    const operation = AppleOperation.parse({
      action,
      calendarId: 'home',
      scope: 'this',
      timeZone: 'UTC',
      idempotencyKey: action,
      ...(action === 'createReminder' ? {} : { id: 'one' }),
      ...(action === 'completeReminder' ? {} : { title: 'Call' })
    })
    await broker.access({ ...connect, source }, active)
    await broker.run({ ...job, source, operation }, current)
    expect(deps.review).toHaveBeenCalledOnce()
    expect(native.perform).toHaveBeenLastCalledWith('reminders', operation, { id: 'event' })
  }
)

it('rejects replies outside the requested list, completion filter or limit', () => {
  const op = AppleOperation.parse({
    action: 'listReminders',
    calendarId: 'home',
    completed: false,
    limit: 1
  })
  const item = {
    id: 'r',
    calendarId: 'home',
    title: 'Call',
    modified: '',
    recurring: false,
    completed: false
  }
  expect(appleResult(op, [item])).toEqual([item])
  for (const bad of [
    [item, item],
    [{ ...item, calendarId: 'other' }],
    [{ ...item, completed: true }],
    [{ ...item, notes: 'hidden' }]
  ]) {
    expect(() => appleResult(op, bad)).toThrow()
  }
})
it('requires a stable ID and original occurrence when updating an event', () => {
  expect(AppleOperation.safeParse({ ...event, action: 'updateEvent' }).success).toBe(false)
  expect(
    AppleOperation.safeParse({
      ...event,
      action: 'updateEvent',
      id: 'item',
      occurrenceStart: dates.start
    }).success
  ).toBe(true)
})

it('keeps a grant and its folders for the next launch, and ends work when it is revoked elsewhere', async () => {
  const { deps, native } = await desktop()
  const indexDb = new ContextIndexDb(':memory:')
  const grants = appleGrantTable(() => indexDb.grants)
  const launch = () => new AppleBroker({ ...deps, grants })
  const read: AppleJob = { ...job, operation: { action: 'listCalendars' } }
  await launch().access(connect, active)

  const next = launch()
  expect((await next.status(card)).granted).toBe(true)
  await next.run(read, current)
  expect(indexDb.grants.find('b', 'apple-calendar')?.mode).toBe('ask_on_write')

  // Another window turns it off, then on again, while the Mac is still reading.
  native.perform.mockImplementationOnce(async () => {
    indexDb.setBotPermission('b', 'apple-calendar', 'off', 1)
    indexDb.setBotPermission('b', 'apple-calendar', 'ask_on_write', 2)
    return { id: 'event' }
  })
  await expect(next.run(read, current)).rejects.toThrow()
  indexDb.setBotPermission('b', 'apple-calendar', 'off')
  await expect(launch().run(read, current)).rejects.toThrow()

  const folder = { id: 'f1', name: 'Notes', path: '/picked/notes', pin: '1:2:3:4' }
  grants.saveFolders('b', [folder])
  expect(grants.granted('b', 'selected-folders')).toBeNull()
  let sameFolder = true
  const folders = new SelectedFolders('/home', async () => sameFolder, grants)
  expect(await folders.status('b')).toEqual([{ id: 'f1', name: 'Notes', available: true }])
  sameFolder = false
  await expect(
    folders.run('b', { action: 'listFolderEntries', folderId: 'f1', path: '', depth: 1, limit: 5 })
  ).rejects.toThrow()
  expect(folders.remove('b', 'f1')).toBe(0)
  expect(grants.folders('b')).toEqual([])
  indexDb.close()
})
