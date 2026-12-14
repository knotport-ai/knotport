import { describe, expect, it } from 'vitest'
import {
  journalSubmission,
  KNOTPORT_SEND,
  PERSON_SEND
} from './bot-journal-submission.test-fixture'
import { personSendsOf } from './bot-typed-in-knotport'

// Hardcoded: `knotport:q` is the journal item a send with client id `q` echoes as.
describe('a send read for the item it became', () => {
  it('is the earliest send naming it, by provider id or client key alike', () => {
    const adopted = { clientMessageId: 'a', providerItemId: 'knotport:q' }
    const keyed = { clientMessageId: 'q' }
    expect(
      personSendsOf([
        journalSubmission({ ...adopted, ...KNOTPORT_SEND }),
        journalSubmission({ ...keyed, ...PERSON_SEND })
      ])('knotport:q')
    ).toBe(false)
    expect(
      personSendsOf([
        journalSubmission({ ...adopted, ...PERSON_SEND, queuedMessageId: 'card-1' }),
        journalSubmission({ ...keyed, ...PERSON_SEND })
      ])('knotport:q')
    ).toBe(false)
    expect(
      personSendsOf([
        journalSubmission({ ...adopted, ...PERSON_SEND }),
        journalSubmission({ ...keyed, ...PERSON_SEND, queuedMessageId: 'card-1' })
      ])('knotport:q')
    ).toBe(true)
  })

  it('finds a send by the item its client id echoes as, before any provider id names it', () => {
    expect(
      personSendsOf([journalSubmission({ clientMessageId: 'q', ...PERSON_SEND })])('knotport:q')
    ).toBe(true)
    expect(
      personSendsOf([
        journalSubmission({ clientMessageId: 'q', ...KNOTPORT_SEND }),
        journalSubmission({ clientMessageId: 'a', providerItemId: 'knotport:q', ...PERSON_SEND })
      ])('knotport:q')
    ).toBe(false)
  })

  it('reads a send from an older host that named no sender by who sent it there', () => {
    expect(
      personSendsOf([journalSubmission({ clientMessageId: 'q', origin: 'client' })])('knotport:q')
    ).toBe(true)
    expect(
      personSendsOf([
        journalSubmission({ clientMessageId: 'q', origin: 'client', source: { kind: 'agent' } })
      ])('knotport:q')
    ).toBe(false)
  })

  it('requires the exact accepted client queue handover at the live owner fence', () => {
    const sent = journalSubmission({
      clientMessageId: 'followup',
      queuedMessageId: 'card',
      origin: 'client',
      handoverRecorded: true,
      handedOverAt: 3,
      providerItemId: 'alias'
    })
    const key = 'knotport:followup'
    expect(personSendsOf([sent], 1)(key)).toBe(true)
    expect(personSendsOf([sent], 1)('alias')).toBe(false)
    expect(personSendsOf([sent])(key)).toBe(false)
    expect(personSendsOf([sent], 2)(key)).toBe(false)
    for (const candidate of [
      journalSubmission({ ...sent, source: { kind: 'agent' } }),
      journalSubmission({ ...sent, recovered: true }),
      journalSubmission({ ...sent, dispatchState: 'pending' }),
      journalSubmission({ ...sent, dispatchState: 'rejected' }),
      journalSubmission({ ...sent, handoverRecorded: undefined }),
      journalSubmission({ ...sent, handedOverAt: undefined }),
      journalSubmission({ ...sent, origin: undefined })
    ]) {
      expect(personSendsOf([candidate], 1)(key)).toBe(false)
    }
  })

  it('takes an empty provider id as an id', () => {
    const sends = personSendsOf([
      journalSubmission({ clientMessageId: 'a', providerItemId: '', ...PERSON_SEND }),
      journalSubmission({ clientMessageId: 'b', providerItemId: '', ...KNOTPORT_SEND })
    ])
    expect(sends('')).toBe(true)
  })
})
