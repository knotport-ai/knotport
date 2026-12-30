import { describe, expect, it, vi } from 'vitest'
import { BESIDE_CONFIRM_MAX, BESIDE_READ_MS, createBesideConfirmations } from './bot-beside-confirm'
import { botFailure, readBotFailure, type BotFailure } from './bot-failure-copy'

const refusal = (confirm: string): BotFailure =>
  botFailure('proposalBeside', { title: 'See to the lease', confirm })

/** A device whose clock the test moves, and which is told a refusal as it is. */
function device() {
  const clock = { now: 10_000 }
  const made = createBesideConfirmations(
    (error) => (error instanceof Error ? null : readBotFailure(error)),
    () => clock.now
  )
  return { ...made, read: () => void (clock.now += BESIDE_READ_MS), clock }
}

describe('a yes said again after its host told of open work beside it', () => {
  it('says back just what it was told of that one thing, once that could be read', async () => {
    const { sayYes, fields, read } = device()
    const send = vi.fn().mockRejectedValueOnce(refusal('a')).mockResolvedValue('started')
    await expect(sayYes(['p-1'], send)).rejects.toMatchObject({ code: 'proposalBeside' })
    // The other half of a double click is no answer to it.
    expect(fields(['p-1'])).toEqual({})
    read()
    expect(fields(['p-2'])).toEqual({})
    expect(await sayYes(['p-1'], send)).toBe('started')
    expect(send.mock.calls).toEqual([[{}], [{ confirmBeside: ['a'] }]])
  })

  it('says back each it was told of, and each once', () => {
    const { told, fields, read } = device()
    for (const token of ['a', 'b', 'a']) {
      told(['p-1'], refusal(token))
    }
    told(['p-2'], refusal('b'))
    read()
    expect(fields(['p-1'])).toEqual({ confirmBeside: ['b', 'a'] })
    expect(fields(['p-1', 'p-2'])).toEqual({ confirmBeside: ['b', 'a'] })
  })

  it('keeps nothing of any other failure, nor of a host that gives no token', () => {
    const { told, fields, read } = device()
    told(['p-1'], new Error('offline'))
    told(['p-1'], botFailure('proposalCovered', { title: 'It', confirm: 'a' }))
    told(['p-1'], botFailure('proposalBeside', { title: 'It' }))
    told(['p-1'], botFailure('proposalBeside', { title: 'It', confirm: 7 }))
    read()
    expect(fields(['p-1'])).toEqual({})
  })

  it('never says more than a host takes, and forgets the oldest', () => {
    const { told, fields, read } = device()
    const many = Array.from({ length: BESIDE_CONFIRM_MAX + 5 }, (_, n) => `t${n}`)
    many.forEach((token) => told(['p-0'], refusal(token)))
    read()
    expect(fields(['p-0']).confirmBeside).toEqual(many.slice(-BESIDE_CONFIRM_MAX))
    many.forEach((token, n) => told([`p-${n + 1}`], refusal(token)))
    read()
    expect(fields(['p-0'])).toEqual({})
    expect(fields([`p-${many.length}`])).toEqual({ confirmBeside: [many.at(-1)] })
  })
})
