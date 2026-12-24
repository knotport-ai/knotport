import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  HOST_BADGE_REPEAT_MS,
  HOST_BADGE_UNSUPPORTED_MS,
  HOST_BADGE_WAKE_MS,
  HostBadgeReporter,
  type HostBadgeOutcome
} from './host-badge-reporter'

let account: string | null
let count: number | null
const send = vi.fn<(count: number) => Promise<HostBadgeOutcome>>()
const withdraw = vi.fn(async (_account: string) => {})
let reporter: HostBadgeReporter

beforeEach(() => {
  vi.useFakeTimers()
  account = 'first'
  count = 0
  send.mockReset().mockResolvedValue('sent')
  withdraw.mockClear()
  reporter = new HostBadgeReporter({
    account: () => account,
    count: async () => count,
    send,
    withdraw
  })
})
afterEach(() => {
  reporter.stop()
  vi.useRealTimers()
})
const sent = () => send.mock.calls.map(([value]) => value)

it('says zero, repeats it before the service forgets, and joins changes made together', async () => {
  reporter.wake()
  reporter.wake()
  await vi.advanceTimersByTimeAsync(HOST_BADGE_WAKE_MS)
  expect(sent()).toEqual([0])
  reporter.wake()
  await vi.advanceTimersByTimeAsync(HOST_BADGE_WAKE_MS)
  expect(sent()).toEqual([0])
  await vi.advanceTimersByTimeAsync(HOST_BADGE_REPEAT_MS)
  expect(sent()).toEqual([0, 0])
  count = 3
  reporter.wake()
  await vi.advanceTimersByTimeAsync(HOST_BADGE_WAKE_MS)
  expect(sent()).toEqual([0, 0, 3])
})

it('says nothing while signed out or uncountable, and speaks again for a new account', async () => {
  count = null
  reporter.wake()
  await vi.advanceTimersByTimeAsync(HOST_BADGE_REPEAT_MS)
  account = null
  count = 2
  await vi.advanceTimersByTimeAsync(HOST_BADGE_REPEAT_MS)
  expect(sent()).toEqual([])
  account = 'first'
  await vi.advanceTimersByTimeAsync(HOST_BADGE_REPEAT_MS)
  account = 'second'
  reporter.wake()
  await vi.advanceTimersByTimeAsync(HOST_BADGE_WAKE_MS)
  expect(sent()).toEqual([2, 2])
})

it('leaves a service without the route alone for a while, and retries after a failure', async () => {
  send.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce('unsupported')
  reporter.wake()
  await vi.advanceTimersByTimeAsync(HOST_BADGE_WAKE_MS + HOST_BADGE_REPEAT_MS)
  expect(send).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(HOST_BADGE_UNSUPPORTED_MS - HOST_BADGE_REPEAT_MS)
  expect(send).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(HOST_BADGE_REPEAT_MS * 2)
  expect(send.mock.calls.length).toBeGreaterThan(2)
})

it('takes its number back once when stopped, and only from the account it told', async () => {
  reporter.stop()
  expect(withdraw).not.toHaveBeenCalled()
  const next = new HostBadgeReporter({
    account: () => account,
    count: async () => 1,
    send,
    withdraw
  })
  next.wake()
  await vi.advanceTimersByTimeAsync(HOST_BADGE_WAKE_MS)
  // Signing out: the live account is already gone, and the number still belongs to the one told.
  account = null
  await next.stop()
  await next.stop()
  expect(withdraw.mock.calls).toEqual([['first']])
  await vi.advanceTimersByTimeAsync(HOST_BADGE_REPEAT_MS * 2)
  expect(send).toHaveBeenCalledTimes(1)
})

it('withdraws only after a report still on its way, so an old number never lands last', async () => {
  let land = (_outcome: HostBadgeOutcome): void => {}
  send.mockReturnValueOnce(new Promise((resolve) => (land = resolve)))
  reporter.wake()
  await vi.advanceTimersByTimeAsync(HOST_BADGE_WAKE_MS)
  // A change meanwhile waits its turn: one request at a time.
  count = 5
  reporter.wake()
  await vi.advanceTimersByTimeAsync(HOST_BADGE_WAKE_MS)
  expect(sent()).toEqual([0])
  const withdrawn = reporter.withdraw()
  await vi.advanceTimersByTimeAsync(0)
  expect(withdraw).not.toHaveBeenCalled()
  land('sent')
  await withdrawn
  expect(withdraw).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(HOST_BADGE_WAKE_MS)
  expect(sent()).toEqual([0, 5])
})
