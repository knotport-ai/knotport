import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  readRights,
  signInToCloud,
  useAppFolder
} from '../../mcp-events/cloud-sign-in.test-fixture'
import {
  resetManagedPolicyStateForTests,
  setManagedPolicyStateForTests
} from '../managed-policy/managed-policy-state'
import { isActiveManagedAuthBlocked } from './active-team-capabilities'
import { watchTeamPolicy } from './team-policy-watch'

const HOUR = 3_600_000
const GRACE_HOURS = 72

describe('watching the organization’s policy', () => {
  let folder: string
  let leaveApp: () => void
  let stop: () => void
  const review = vi.fn<(blocked: boolean) => void>()

  beforeEach(() => {
    vi.useFakeTimers()
    folder = mkdtempSync(join(tmpdir(), 'team-policy-'))
    leaveApp = useAppFolder(() => folder)
    review.mockReset()
    signInToCloud(folder, 'account-a')
    setManagedPolicyStateForTests({
      status: 'active',
      policy: { requireSignIn: true, offlineGraceHours: GRACE_HOURS, source: 'macos-mdm' }
    })
  })

  afterEach(() => {
    stop()
    expect(vi.getTimerCount()).toBe(0)
    resetManagedPolicyStateForTests()
    vi.useRealTimers()
    leaveApp()
    rmSync(folder, { recursive: true, force: true })
  })

  async function watching(): Promise<void> {
    await vi.advanceTimersByTimeAsync(0)
    stop = watchTeamPolicy(() => review(isActiveManagedAuthBlocked()))
  }

  it('tells once when the offline grace runs out, though nothing else happens', async () => {
    readRights(folder, Date.now())
    await watching()
    await vi.advanceTimersByTimeAsync(GRACE_HOURS * HOUR)
    expect(review).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(review.mock.calls).toEqual([[true]])
    await vi.advanceTimersByTimeAsync(GRACE_HOURS * HOUR)
    expect(review).toHaveBeenCalledTimes(1)
  })

  it('waits for the new end once the account’s rights were confirmed again', async () => {
    readRights(folder, Date.now())
    await watching()
    await vi.advanceTimersByTimeAsync(HOUR)
    readRights(folder, Date.now())
    await vi.advanceTimersByTimeAsync(0)
    expect(review.mock.calls.every(([blocked]) => !blocked)).toBe(true)
    review.mockReset()
    await vi.advanceTimersByTimeAsync(GRACE_HOURS * HOUR)
    expect(review).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(review.mock.calls).toEqual([[true]])
  })

  it('finds out within a minute when the computer slept past the end', async () => {
    readRights(folder, Date.now())
    await watching()
    await vi.advanceTimersByTimeAsync(HOUR)
    // Asleep: the time went on, and no timer with it.
    vi.setSystemTime(Date.now() + GRACE_HOURS * HOUR)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(review.mock.calls).toEqual([[true]])
  })

  it('tells of nothing after it was stopped, and waits for nothing without such a policy', async () => {
    readRights(folder, Date.now() - GRACE_HOURS * HOUR + 1_000)
    await watching()
    stop()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(review).not.toHaveBeenCalled()

    resetManagedPolicyStateForTests()
    await watching()
    expect(vi.getTimerCount()).toBe(0)
  })
})
