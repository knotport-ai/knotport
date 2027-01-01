import { describe, expect, it, vi } from 'vitest'
import {
  createReadFailure,
  isMadeByLoader,
  isReadFailure,
  readFailureCause,
  readStateFrom,
  reissueReadFailure,
  type ReadFailure,
  type ReadState
} from './make-read-state'

const MARKER = 'ECONNREFUSED 10.0.0.7:4317'
const none = { answer: null, failure: null, refreshing: false }

describe('readStateFrom', () => {
  it('is loading until there is an answer or a failure', () => {
    expect(readStateFrom(none)).toMatchObject({ status: 'loading' })
    expect(readStateFrom({ ...none, refreshing: true })).toMatchObject({ status: 'loading' })
  })

  it('holds a value only once there is an answer, whatever the value', () => {
    for (const value of [0, '', false, null, []]) {
      expect(readStateFrom({ ...none, answer: { value } })).toMatchObject({
        status: 'ready',
        value,
        stale: null,
        refreshing: false
      })
    }
    expect(readStateFrom(none)).not.toHaveProperty('value')
  })

  it('fails with no answer, and marks an answer it kept', () => {
    const failure = createReadFailure(new Error('offline'), () => {})
    expect(readStateFrom({ ...none, failure })).toMatchObject({ status: 'failed', failure })
    const kept = readStateFrom({ ...none, answer: { value: 'last' }, failure })
    expect(kept).toMatchObject({ status: 'ready', value: 'last', stale: failure })
  })

  it('says a failure is asked again without making it another failure', () => {
    const failure = createReadFailure(new Error('offline'), () => {})
    const again = readStateFrom({ ...none, failure, refreshing: true })
    expect(again).toMatchObject({
      status: 'failed',
      failure: { id: failure.id, retry: failure.retry, retrying: true }
    })
    expect(readStateFrom({ ...none, failure })).toMatchObject({ failure: { retrying: false } })
  })

  it('has nothing to retry or show while it cannot be asked', () => {
    const failure = createReadFailure(new Error('offline'), () => {})
    const away = readStateFrom({
      available: false,
      answer: { value: 'last' },
      failure,
      refreshing: true
    })
    expect(Object.keys(away)).toEqual(['status'])
    expect(away.status).toBe('away')
  })

  it('cannot be written by hand', () => {
    // @ts-expect-error A loader makes these; a screen only receives them.
    const byHand: ReadState<string> = { status: 'loading' }
    // @ts-expect-error Neither can a failure be.
    const failure: ReadFailure = { id: 1, retry: () => {}, retrying: false }
    expect([byHand, failure].map(isMadeByLoader)).toEqual([false, false])
  })

  it('cannot be spread from one with a change', () => {
    const failure = createReadFailure(new Error(MARKER), () => {})
    const kept = readStateFrom({ ...none, answer: { value: 'last' }, failure })
    if (kept.status !== 'ready') {
      throw new Error('A kept value is ready')
    }
    // @ts-expect-error A copy with another value is not an answer.
    const edited: ReadState<string> = { ...kept, value: 'other' }
    // @ts-expect-error Nor is one that drops the mark of a failed check.
    const unmarked: ReadState<string> = { ...kept, stale: null }
    // @ts-expect-error Nor is a failure with another retry.
    const redirected: ReadFailure = { ...failure, retry: () => {} }
    expect([kept, failure].map(isMadeByLoader)).toEqual([true, true])
    expect([edited, unmarked, redirected].map(isMadeByLoader)).toEqual([false, false, false])
    expect(readFailureCause(redirected)).toBeUndefined()
    expect(readStateFrom({ ...none, failure: redirected })).toMatchObject({ status: 'loading' })
    // The type lets this through; only asking at run time tells.
    const assigned: ReadFailure = Object.assign({}, failure, { retrying: false })
    expect(isMadeByLoader(assigned)).toBe(false)
    expect(
      [failure, redirected, assigned, Object.create(failure), kept, null].map(isReadFailure)
    ).toEqual([true, false, false, false, false, false])
  })
})

describe('createReadFailure', () => {
  it('numbers each failed request', () => {
    const error = new Error('offline')
    expect(createReadFailure(error, () => {}).id).not.toBe(createReadFailure(error, () => {}).id)
  })

  it('keeps the raw reason out of everything a screen can reach', () => {
    const cause = Object.assign(new Error(MARKER), { code: MARKER })
    const failure = createReadFailure(cause, vi.fn())
    for (const refreshing of [false, true]) {
      const reads = [
        readStateFrom({ answer: null, failure, refreshing }),
        readStateFrom({ answer: { value: 'last' }, failure, refreshing })
      ]
      expect(JSON.stringify(reads)).not.toContain('ECONN')
    }
    expect(Reflect.ownKeys(failure)).toEqual(['id', 'retry', 'retrying'])
    expect(readFailureCause(failure)).toBe(cause)
  })

  it('gives the reason of a failure that is being asked again', () => {
    const cause = new Error(MARKER)
    const failure = createReadFailure(cause, () => {})
    const read = readStateFrom({ answer: null, failure, refreshing: true })
    expect(read.status === 'failed' && readFailureCause(read.failure)).toBe(cause)
  })
  it('stays the same failure for the next screen, with a retry of its own', () => {
    const cause = new Error(MARKER)
    const [first, next] = [vi.fn(), vi.fn()]
    const failure = createReadFailure(cause, first)
    const reissued = reissueReadFailure(failure, next)
    expect(reissued).toMatchObject({ id: failure.id, retry: next, retrying: false })
    expect(readFailureCause(reissued)).toBe(cause)
  })
})
