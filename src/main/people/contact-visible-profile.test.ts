import { describe, expect, it } from 'vitest'
import { AccountIdSchema } from '../../shared/conversations/people'
import { parseAccountProfile } from '../../shared/conversations/people-account-wire'
import { contactVisibleProfileOf, stillShowsProfile } from './contact-visible-profile'

const AVA = AccountIdSchema.parse('acct_ava')

const ACCOUNT = {
  accountId: AVA,
  knotportId: 'ava',
  displayName: 'Ava Lin',
  primaryEmail: 'ava.private@example.com',
  about: 'Studies river sensors.',
  location: 'Lisbon',
  timeZone: 'Europe/Lisbon',
  website: 'https://ava.example',
  profileCard: {
    headline: 'Hydrology researcher',
    bio: 'Builds cheap flood sensors.',
    focusAreas: ['Flood sensing', 'Low-power radio'],
    workingStyle: ['Writes things down'],
    workingOnGroups: [
      {
        id: 'delta',
        label: 'Delta field study',
        category: 'working_on',
        notes: [{ text: 'Budget is not signed yet', sourceFile: 'MEMORY.md', date: '2026-12-01' }]
      },
      { id: 'mentor', label: 'Mentoring students', category: 'can_help' },
      { id: 'old', label: 'Left the harbour project', category: 'earlier' }
    ],
    cardDesign: 'ocean',
    cardIcon: 'rocket',
    builtBy: 'agent'
  }
}

const visibleIn = (account: unknown) => contactVisibleProfileOf(parseAccountProfile(account))

describe('the owner profile a contact may be told', () => {
  it('holds the whole public card, and none of the notes, sources or account details behind it', () => {
    const profile = visibleIn(ACCOUNT)

    expect(profile).toEqual({
      displayName: 'Ava Lin',
      headline: 'Hydrology researcher',
      about: 'Studies river sensors.',
      bio: 'Builds cheap flood sensors.',
      focusAreas: ['Flood sensing', 'Low-power radio'],
      workingStyle: ['Writes things down'],
      topics: { working_on: ['Delta field study'], can_help: ['Mentoring students'] },
      location: 'Lisbon',
      website: 'https://ava.example'
    })
    expect(JSON.stringify(profile)).not.toMatch(/Budget|MEMORY\.md|private@example/)
  })

  it('is nothing when only the name is filled in', () => {
    expect(visibleIn({ accountId: AVA, displayName: 'Ava Lin' })).toBeNull()
  })

  it('keeps the rest of the account readable when its card is not', () => {
    const account = parseAccountProfile({ ...ACCOUNT, profileCard: { focusAreas: 'rivers' } })
    expect(account.profileCard).toBeUndefined()
    expect(contactVisibleProfileOf(account)).toMatchObject({ about: 'Studies river sensors.' })
  })
})

describe('whether what was told still stands', () => {
  const given = visibleIn(ACCOUNT)!

  it.each<[string, Partial<typeof given>]>([
    ['reworded', { headline: 'Rewritten' }],
    ['removed', { website: null }],
    ['dropped from a list', { focusAreas: ['Flood sensing'] }],
    ['dropped from the topics', { topics: {} }],
    ['moved to another text', { headline: null, about: 'Hydrology researcher' }],
    [
      'moved to another list',
      { focusAreas: [], workingStyle: ['Writes things down', 'Flood sensing', 'Low-power radio'] }
    ],
    [
      'moved from working on to interests',
      { topics: { interests: ['Delta field study'], can_help: ['Mentoring students'] } }
    ]
  ])('does not once a fact is %s', (_, change) => {
    expect(stillShowsProfile(given, { ...given, ...change })).toBe(false)
  })

  it('does when facts were only added or put in another order', () => {
    const { topics } = given
    expect(
      stillShowsProfile(given, {
        ...given,
        focusAreas: ['Low-power radio', 'Field radios', 'Flood sensing'],
        topics: {
          ...topics,
          working_on: ['Harbour model', ...topics.working_on!],
          interests: ['Delta field study']
        }
      })
    ).toBe(true)
  })
})
