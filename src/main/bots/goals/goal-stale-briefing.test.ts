// A press on a card that no longer has the proposal: it went back to its own bot, or a later briefing
// lists it, between the press and the write. The host goes by the briefing the press names.
import { afterEach, expect, it } from 'vitest'
import { on, openJourney, type Journey } from './goal-journey.test-fixture'
import {
  bot,
  briefingsIn,
  itemsIn,
  proposesIn,
  superagent
} from './goal-rollup-journey.test-fixture'

let journey: Journey
afterEach(() => journey.close())

const chief = superagent()
/** One proposal, and the briefing that brought it. */
async function briefed() {
  chief.paused = false
  journey = openJourney([chief, bot('docs')])
  const id = proposesIn(journey, 'docs', 'Update the setup guide')
  await journey.at(on(1, 8, 1))
  return { id, rollupId: briefingsIn(journey)[0]!.rollupId }
}
const answers = (proposalId: string, response: string, rollupId?: string) =>
  journey.call<{ handled: boolean }>('bots.proposals.respond', {
    botId: 'docs',
    proposalId,
    response,
    ...(rollupId ? { rollupId } : {})
  })
const snoozes = (proposalId: string, until: number, rollupId?: string) =>
  journey.call('bots.proposals.snooze', {
    botId: 'docs',
    proposalId,
    until,
    ...(rollupId ? { rollupId } : {})
  })

it('answers nothing that went back to its bot’s own chat, where it can still be answered', async () => {
  const { id, rollupId } = await briefed()
  chief.paused = true
  await journey.until(on(1, 8, 20))
  const before = journey.goals.proposal(id)
  expect(before).toMatchObject({ state: 'presented', rollupId: null })
  for (const response of ['accept', 'not_now', 'less_like_this', 'auto_draft_next']) {
    await expect(answers(id, response, rollupId)).rejects.toThrow(/not in this briefing/)
  }
  await expect(snoozes(id, on(2, 9), rollupId)).rejects.toThrow(/not in this briefing/)
  expect(journey.goals.proposal(id)).toEqual(before)
  expect(itemsIn(journey, 'docs')).toMatchObject([{ status: 'needs_you' }])
  expect(journey.goals.owedFeedback('docs')).toEqual([])
  // From its Goals page or its card there, which name no briefing.
  expect(await answers(id, 'accept')).toMatchObject({ handled: false })
  expect(itemsIn(journey, 'docs')).toMatchObject([{ status: 'working' }])
})

it('puts off nothing that a later briefing lists, nor answers it, but on that one', async () => {
  const { id, rollupId } = await briefed()
  await snoozes(id, on(1, 12), rollupId)
  await journey.at(on(1, 13, 1))
  const later = briefingsIn(journey).at(-1)!.rollupId
  expect(later).not.toBe(rollupId)
  const before = journey.goals.proposal(id)
  expect(before).toMatchObject({ rollupId: later, snoozedUntil: null })
  await expect(snoozes(id, on(2, 9), rollupId)).rejects.toThrow(/not in this briefing/)
  await expect(answers(id, 'accept', rollupId)).rejects.toThrow(/not in this briefing/)
  expect(journey.goals.proposal(id)).toEqual(before)
  expect(itemsIn(journey, 'docs')).toEqual([])
  await snoozes(id, on(2, 9), later)
  expect(journey.goals.proposal(id)!.snoozedUntil).toBe(on(2, 9))
  expect(await answers(id, 'accept', later)).toMatchObject({ handled: false })
})

it('takes an answer from its Goals page while a briefing has it', async () => {
  const { id } = await briefed()
  await snoozes(id, on(2, 9))
  expect(await answers(id, 'accept')).toMatchObject({ handled: false })
  // Pressed again on the card, it was answered already, which is no error.
  expect(await answers(id, 'accept', briefingsIn(journey)[0]!.rollupId)).toMatchObject({
    handled: true
  })
  expect(itemsIn(journey, 'docs')).toHaveLength(1)
})
