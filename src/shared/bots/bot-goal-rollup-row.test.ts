import { describe, expect, it } from 'vitest'
import type { GoalRollupRow } from './bot-goal-rollup-cards'
import {
  goalRollupRowState,
  proposalIdsByBot,
  proposalSnoozedUntil,
  unreadProposals,
  waitsInBriefing,
  type BotProposalsRead,
  type BriefedProposal
} from './bot-goal-rollup-row'

const NOW = 1_000_000
const LATER = NOW + 60_000

const standing = (id: string, over: Partial<BriefedProposal> = {}): BriefedProposal => ({
  id,
  state: 'presented',
  rollupId: 'ru-1',
  mergedInto: null,
  snoozedUntil: null,
  ...over
})
const read = (...proposals: BriefedProposal[]) => new Map(proposals.map((one) => [one.id, one]))
/** The guide's links, as their host has them: shown with the guide. */
const beside = (over: Partial<BriefedProposal> = {}) =>
  standing('links', { mergedInto: 'guide', ...over })

describe('goalRollupRowState', () => {
  const row: GoalRollupRow = {
    botId: 'docs',
    botName: 'Docs',
    id: 'guide',
    title: 'Update the setup guide',
    also: [{ botId: 'api', botName: 'API', id: 'links', title: 'Repair the guide’s links' }]
  }
  const stateOf = (
    map: ReadonlyMap<string, BriefedProposal>,
    asked: { chosen?: string; unread?: ReadonlySet<string> } = {}
  ) => goalRollupRowState(row, 'ru-1', map, asked)
  const lead = (...asked: Parameters<typeof stateOf>) => {
    const state = stateOf(...asked)
    return [state.lead.id, state.others.map(({ id }) => id)]
  }

  it('shows the kept one, with the bots that proposed the same, before anything is read', () => {
    const unread = new Set(['guide', 'links'])
    expect(lead(read(), { unread })).toEqual(['guide', ['links']])
    const state = stateOf(read(), { unread })
    expect([state.proposal, state.known]).toEqual([undefined, false])
  })

  it('answers for the bot its owner chose while that one still waits', () => {
    const chosen = { chosen: 'links' }
    expect(lead(read(standing('guide'), beside()), chosen)).toEqual(['links', ['guide']])
    const answered = read(standing('guide'), beside({ state: 'withdrawn' }))
    expect(lead(answered, chosen)).toEqual(['guide', []])
  })

  it('moves to the one still waiting when the kept one went, then to the one taken up', () => {
    const gone = standing('guide', { state: 'withdrawn' })
    expect(lead(read(gone, beside()))).toEqual(['links', []])
    expect(lead(read(gone, beside({ state: 'accepted' })))).toEqual(['links', []])
    expect(lead(read(gone, beside({ state: 'declined' })))).toEqual(['guide', []])
  })

  it('is not known whole until each one in it was read, and names the one that was not', () => {
    const half = { unread: new Set(['links']) }
    expect(lead(read(standing('guide')), half)).toEqual(['guide', ['links']])
    expect(stateOf(read(standing('guide')), half).known).toBe(false)
    expect(stateOf(read(standing('guide'))).known).toBe(true)
    // Read, and no longer kept: there is nothing left for an answer to reach.
    expect(lead(read(standing('guide')))).toEqual(['guide', []])
  })

  it('says which of them ended another way', () => {
    const state = stateOf(read(standing('guide', { state: 'accepted' }), beside()))
    expect(state.lead.id).toBe('links')
    expect(state.apart.map(({ ref, proposal }) => [ref.id, proposal.state])).toEqual([
      ['guide', 'accepted']
    ])
  })

  it.each([
    ['went back to its bot’s own chat', { rollupId: null, mergedInto: null }],
    ['is in a later briefing', { rollupId: 'ru-2', mergedInto: null }],
    ['is not shown as the same thing any more', { mergedInto: null }]
  ])('answers nothing for another that %s', (_where, over) => {
    const state = stateOf(read(standing('guide'), beside(over)))
    expect([state.lead.id, state.others]).toEqual(['guide', []])
    expect(state.apart.map(({ ref }) => ref.id)).toEqual(['links'])
  })

  it('leads with the one that still waits here when the kept one moved', () => {
    const moved = standing('guide', { rollupId: null })
    const state = stateOf(read(moved, beside({ mergedInto: null })))
    expect([state.lead.id, state.others]).toEqual(['links', []])
    expect(state.apart.map(({ ref }) => ref.id)).toEqual(['guide'])
    // With neither here, the kept one says where it is, and answers for nobody.
    const both = stateOf(read(moved, beside({ rollupId: null, mergedInto: null })))
    expect([both.lead.id, both.others]).toEqual(['guide', []])
    expect(waitsInBriefing(both.proposal!, 'ru-1')).toBe(false)
  })
})

describe('unreadProposals', () => {
  const asked = proposalIdsByBot([
    { botId: 'docs', id: 'guide' },
    { botId: 'docs', id: 'typo' },
    { botId: 'api', id: 'links' }
  ])
  const told = (
    ids: string[],
    over: Partial<BotProposalsRead<{ id: string }, number>> = {}
  ): BotProposalsRead<{ id: string }, number> => ({
    proposals: ids.map((id) => ({ id })),
    missing: [],
    failed: false,
    on: 1,
    ...over
  })
  const unreadOf = (byBot: Parameters<typeof unreadProposals<number>>[1], on = 1) => {
    const { unread, failed } = unreadProposals(asked, byBot, on)
    return [[...unread], failed]
  }

  it('has every one until its bot was read', () => {
    expect(unreadOf({})).toEqual([['guide', 'typo', 'links'], false])
    expect(unreadOf({ docs: told(['guide', 'typo']) })).toEqual([['links'], false])
    expect(unreadOf({ docs: told(['guide', 'typo']), api: told(['links']) })).toEqual([[], false])
  })

  it('tells one its host no longer keeps from one that was left out', () => {
    const api = told(['links'])
    expect(unreadOf({ docs: told(['guide'], { missing: ['typo'] }), api })).toEqual([[], false])
    expect(unreadOf({ docs: told(['guide']), api })).toEqual([['typo'], true])
  })

  it('has every one of a read that failed, or came over an earlier connection', () => {
    const api = told(['links'])
    expect(unreadOf({ docs: told(['guide', 'typo'], { failed: true }), api })).toEqual([
      ['guide', 'typo'],
      true
    ])
    const docs = told(['guide', 'typo'])
    // Asked again since, and still on its way: nothing failed.
    expect(unreadOf({ docs, api: { ...api, on: 2 } }, 2)).toEqual([['guide', 'typo'], false])
  })
})

it('waits on the card that lists it now, snoozed or not', () => {
  expect(waitsInBriefing(standing('guide'), 'ru-1')).toBe(true)
  expect(waitsInBriefing(standing('guide', { snoozedUntil: LATER }), 'ru-1')).toBe(true)
  expect(waitsInBriefing(standing('guide'), 'ru-2')).toBe(false)
  expect(waitsInBriefing(standing('guide', { rollupId: null }), 'ru-1')).toBe(false)
  expect(waitsInBriefing(standing('guide', { state: 'accepted' }), 'ru-1')).toBe(false)
  expect(proposalSnoozedUntil(standing('guide', { snoozedUntil: LATER }), NOW)).toBe(LATER)
  expect(proposalSnoozedUntil(standing('guide', { snoozedUntil: NOW }), NOW)).toBeNull()
})
