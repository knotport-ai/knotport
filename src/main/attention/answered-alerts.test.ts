import { afterEach, describe, expect, it, vi } from 'vitest'
import { botAccessRequestNoticeId } from '../../shared/bots/bot-access-request'
import { writeApprovalNoticeId } from '../../shared/context-adapters/write-approval-notice'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { answeredAlerts, refreshAnswers, settleAccessAlerts } from './answered-alerts'

const { approvals, reading } = vi.hoisted(() => ({
  approvals: new Map<string, { status: string }>(),
  reading: { fails: false }
}))
vi.mock('../context-adapters/context-adapter-runtime', () => ({
  getContextAdapterRuntime: () => ({
    indexDb: {
      getApprovalRequest: (id: string) => {
        if (reading.fails) {
          throw new Error('The file is locked')
        }
        return approvals.get(id) ?? null
      }
    }
  })
}))
afterEach(() => {
  approvals.clear()
  reading.fails = false
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const refs = (ids: readonly string[]) => ids.map((id) => ({ id, version: 1 }))
/** A runtime that knows of these requests; `check` asks the cloud for them again. */
function runtime(open: readonly string[] | null, check: () => Promise<boolean> = async () => true) {
  const botAccessWatch = open && { waits: (id: string) => open.includes(id), check }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these reads are made of the runtime.
  return { botAccessWatch } as unknown as KnotportRuntimeService
}

it('finds a write that was settled or ran out, and none that waits for a yes', () => {
  approvals.set('open', { status: 'pending' })
  approvals.set('given', { status: 'approved' })
  const alerts = refs(['open', 'given', 'gone'].map(writeApprovalNoticeId))
  expect(answeredAlerts(runtime([]), alerts)).toEqual(alerts.slice(1))
})

it('finds a request for access that nobody asks any more, where there is any watch over them', () => {
  const alerts = refs(['open', 'gone'].map(botAccessRequestNoticeId))
  expect(answeredAlerts(runtime(['open']), alerts)).toEqual(alerts.slice(1))
  expect(answeredAlerts(runtime(null), alerts)).toEqual([])
})

it('keeps what it can’t read, and what has no answer', () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  reading.fails = true
  const alerts = refs(['turn-1', writeApprovalNoticeId('unreadable')])
  expect(answeredAlerts(runtime([]), alerts)).toEqual([])
})

it('lets go of what tells of a request for access, and of nothing else', () => {
  const settled: string[] = []
  const alerts = [botAccessRequestNoticeId('one'), botAccessRequestNoticeId('two'), 'one']
  const attention = {
    settle: (dealtWith: (alert: { id: string; target: object }) => boolean) =>
      void settled.push(...alerts.filter((id) => dealtWith({ id, target: {} })))
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only this is asked of the runtime.
  settleAccessAlerts({ attention } as unknown as KnotportRuntimeService, (id) => id === 'one')
  expect(settled).toEqual([botAccessRequestNoticeId('one')])
})

describe('asking the cloud again', () => {
  const access = refs([botAccessRequestNoticeId('one')])

  it('is for requests for access alone', async () => {
    const warned = vi.spyOn(console, 'warn')
    const check = vi.fn(async () => true)
    await refreshAnswers(runtime([], check), refs(['turn-1', writeApprovalNoticeId('w')]))
    await refreshAnswers(runtime([], check), [])
    expect(check).not.toHaveBeenCalled()
    await refreshAnswers(runtime([], check), access)
    expect(check).toHaveBeenCalledOnce()
    await refreshAnswers(runtime(null), access)
    expect(warned).not.toHaveBeenCalled()
  })

  it('says so when the cloud can’t tell', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await refreshAnswers(
      runtime([], async () => false),
      access
    )
    expect(warned.mock.calls).toEqual([[expect.stringContaining('could not say')]])
  })

  it('keeps no alert waiting on a cloud that does not answer', async () => {
    vi.useFakeTimers()
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    let over = false
    const asked = refreshAnswers(
      runtime([], () => new Promise(() => undefined)),
      access
    ).then(() => (over = true))
    await vi.advanceTimersByTimeAsync(4_999)
    expect(over).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await asked
    expect(over).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
    // Apart from a cloud that can't tell, so the two are not taken for each other.
    expect(warned.mock.calls).toEqual([[expect.stringContaining('took too long')]])
  })
})
