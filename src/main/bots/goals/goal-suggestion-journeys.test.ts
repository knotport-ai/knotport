// A look's suggestion and the proposal that mirrors it: answering either is its owner's own act.
import { afterEach, describe, expect, it } from 'vitest'
import type { RpcContext } from '../../runtime/rpc/core'
import type { RpcCallerIdentity } from '../../runtime/rpc/callers/rpc-caller-identity'
import SyncDatabase from '../../sqlite/sync-database'
import { beginRun } from '../bot-look-around-state'
import { suggest } from '../bot-look-around-suggest'
import { on, openJourney, type Journey } from './goal-journey.test-fixture'
import {
  arranges,
  bot,
  briefingsIn,
  itemsIn,
  proposesIn,
  SUPERAGENT,
  superagent
} from './goal-rollup-journey.test-fixture'
import { syncDefaultGoal } from './goal-look-around-migration'
import { mirrorSuggestion } from './goal-suggestion-mirror'

let journey: Journey
afterEach(() => journey.close())

const LINK = 'https://github.com/acme/api/pull/12'
const suggested = {
  title: 'Update the setup guide',
  why: 'It is out of date.',
  ask: 'Update it.',
  link: LINK
}

/** Docs' suggestion, its mirrored proposal, and what Api proposed of the same thing, in one row. */
async function briefed() {
  journey = openJourney([superagent(), bot('docs'), bot('api')])
  const { runtime, goals } = journey
  await journey.minute()
  const outcome = runtime.lookAround.update('docs', (state) => {
    const looking = beginRun(state, 'look-1', on(1, 7))
    const next = suggest(looking, 'look-1', suggested, on(1, 7))
    return { state: next.state, result: next.outcome }
  })
  if (!outcome.ok) {
    throw new Error(outcome.refusal)
  }
  const { suggestion } = outcome
  mirrorSuggestion(runtime, 'docs', suggestion)
  mirrorSuggestion(runtime, 'api', {
    ...suggested,
    id: 'su-api',
    title: 'Update the Setup Guide',
    link: `${LINK}0`
  })
  await journey.settle()
  sameTarget('su-api', suggestion.id)
  proposesIn(journey, 'api', 'Fix the slow query')
  proposesIn(journey, 'docs', 'Fix a typo')
  journey.answerWith(
    arranges((ref) => ({
      rank: [ref(suggested.title)],
      merge: [{ keep: ref(suggested.title), also: [ref('Update the Setup Guide')] }]
    }))
  )
  await journey.at(on(1, 7, 50))
  await journey.at(on(1, 8))
  const mirrored = goals.proposalOfSuggestion('docs', suggestion.id)!
  const twin = goals.proposalOfSuggestion('api', 'su-api')!
  return { suggestionId: suggestion.id, mirrored: mirrored.id, twin: twin.id }
}
type World = Awaited<ReturnType<typeof briefed>>

/** Two of one thing, as a host kept them that did not yet look for the first when the second came. */
function sameTarget(suggestionId: string, as: string): void {
  const db = new SyncDatabase(journey.paths.goals)
  db.prepare(
    `UPDATE goal_proposals SET scope_key =
       (SELECT scope_key FROM goal_proposals WHERE suggestion_id = ?) WHERE suggestion_id = ?`
  ).run(as, suggestionId)
  db.close()
}

const stateOf = (id: string) => journey.goals.proposal(id)!.state
const suggestionIs = (id: string) =>
  journey.runtime.lookAround.get('docs').suggestions.find((entry) => entry.id === id)!.status
const answers = async (
  how: 'start' | 'dismiss',
  { suggestionId }: World,
  caller?: RpcCallerIdentity,
  over?: Partial<RpcContext>
) => {
  // A handler that refuses at once throws, and one that waits rejects: a caller sees one thing.
  const sent = (async () =>
    journey.call<{ ask?: string }>(
      `bots.suggestions.${how}`,
      { botId: 'docs', suggestionId },
      caller,
      over
    ))()
  await sent.catch(() => undefined)
  await journey.settle()
  return sent
}

const NOT_THE_OWNER: [string, RpcCallerIdentity, Partial<RpcContext>][] = [
  ['an agent’s CLI', { kind: 'local-cli' }, {}],
  [
    'a teammate a bot is shared with',
    { kind: 'desktop' },
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the gate reads only which kind of scope calls.
    { callerScope: { kind: 'bot-share', botId: 'docs', accountId: 'someone' } }
  ]
]

describe.each(['start', 'dismiss'] as const)('%s in Up next', (how) => {
  it.each(NOT_THE_OWNER)(
    'refuses %s, and leaves everything as it was',
    async (_who, caller, over) => {
      const world = await briefed()
      await expect(answers(how, world, caller, over)).rejects.toThrow(/Only your owner/)
      expect(suggestionIs(world.suggestionId)).toBe('open')
      expect([stateOf(world.mirrored), stateOf(world.twin)]).toEqual(['presented', 'presented'])
      expect(journey.goals.proposal(world.twin)!.mergedInto).toBe(world.mirrored)
    }
  )

  it.each([
    ['in Knotport', undefined, undefined],
    ['on their phone', { kind: 'paired-device', deviceId: 'p' } as const, { pairedDeviceId: 'p' }]
  ])(
    'is the owner’s %s, and ends the one proposal that mirrors it',
    async (_where, caller, over) => {
      const world = await briefed()
      const answer = await answers(how, world, caller, over)
      // Begun, with an item to show for it, so there is nothing left for its owner to send.
      const [item] = itemsIn(journey, 'docs')
      expect(answer).toEqual(
        how === 'start'
          ? { ask: '', botId: 'docs', started: { itemUid: item!.uid } }
          : expect.not.objectContaining({ started: expect.anything() })
      )
      expect(item?.status).toBe(how === 'start' ? 'working' : undefined)
      expect(suggestionIs(world.suggestionId)).toBe(how === 'start' ? 'started' : 'dismissed')
      // The other bot's is not shown in Up next, so it still waits where it is.
      expect([stateOf(world.mirrored), stateOf(world.twin)]).toEqual([
        how === 'start' ? 'accepted' : 'declined',
        'presented'
      ])
      expect(journey.goals.briefedProposals(SUPERAGENT).map(({ id }) => id)).toContain(world.twin)
    }
  )
})

describe('a proposal and a suggestion that only read the same', () => {
  /** Docs' own goal proposes in the very words of a suggestion that waits in its Up next. */
  const sameWords = async () => {
    journey = openJourney([superagent(), bot('docs')])
    await journey.minute()
    const outcome = journey.runtime.lookAround.update('docs', (state) => {
      const next = suggest(beginRun(state, 'look-1', on(1, 7)), 'look-1', suggested, on(1, 7))
      return { state: next.state, result: next.outcome }
    })
    const id = proposesIn(journey, 'docs', suggested.title)
    await journey.at(on(1, 8, 1))
    return { id, suggestionId: outcome.ok ? outcome.suggestion.id : '' }
  }

  it.each(['accept', 'not_now'] as const)(
    'are answered apart: "%s" leaves Up next alone',
    async (response) => {
      const { id, suggestionId } = await sameWords()
      await journey.respond(id, response, 'docs')
      expect(stateOf(id)).toBe(response === 'accept' ? 'accepted' : 'declined')
      expect(suggestionIs(suggestionId)).toBe('open')
    }
  )

  it.each(['start', 'dismiss'] as const)(
    'are answered apart: %s in Up next leaves the proposal alone',
    async (how) => {
      const { id, suggestionId } = await sameWords()
      await answers(how, { suggestionId, mirrored: id, twin: '' })
      expect(suggestionIs(suggestionId)).toBe(how === 'start' ? 'started' : 'dismissed')
      expect(stateOf(id)).toBe('presented')
    }
  )
})

describe('a suggestion and its proposal with no link between them', () => {
  const plain = { title: suggested.title, why: suggested.why, ask: suggested.ask }

  /** A suggestion that waits in Docs' Up next, before or after its goals first ran. */
  const looked = async (words: typeof plain, { started } = { started: true }) => {
    journey = openJourney([superagent(), bot('docs')])
    if (started) {
      await journey.minute()
    }
    const outcome = journey.runtime.lookAround.update('docs', (state) => {
      const next = suggest(beginRun(state, 'look-1', on(1, 7)), 'look-1', words, on(1, 7))
      return { state: next.state, result: next.outcome }
    })
    if (!outcome.ok) {
      throw new Error(outcome.refusal)
    }
    return outcome.suggestion
  }

  it('are the one it had already when it says the very same', async () => {
    const suggestion = await looked(plain)
    await mirrorSuggestion(journey.runtime, 'docs', { ...plain, id: 'su-before' })
    const { id } = journey.goals.proposalOfSuggestion('docs', 'su-before')!
    await mirrorSuggestion(journey.runtime, 'docs', suggestion)
    expect(journey.goals.proposalOfSuggestion('docs', suggestion.id)?.id).toBe(id)
    expect(journey.goals.listProposals('docs')).toHaveLength(1)
  })

  it('are a new one in the place of what nobody saw, when it says more than its name', async () => {
    const suggestion = await looked(plain)
    const before = { ...plain, id: 'su-before', why: 'It has a dead link.' }
    await mirrorSuggestion(journey.runtime, 'docs', before)
    const { id } = journey.goals.proposalOfSuggestion('docs', 'su-before')!
    await mirrorSuggestion(journey.runtime, 'docs', suggestion)
    expect(journey.goals.proposal(id)).toBeNull()
    expect(journey.goals.listProposals('docs')).toMatchObject([
      { suggestionId: suggestion.id, why: plain.why, state: 'queued' }
    ])
  })

  it.each([
    ['says the very same', plain.why, true],
    ['is only called the same', 'It has a dead link.', false]
  ])('from an older Knotport go together only when it %s', async (_what, why, together) => {
    const suggestion = await looked(plain, { started: false })
    const { runtime, goals, paths } = journey
    await syncDefaultGoal(
      runtime.goals,
      bot('docs'),
      runtime.lookAround.get('docs'),
      on(0, 10),
      async () => null
    )
    const { id } = goals.proposalOfSuggestion('docs', suggestion.id)!
    const db = new SyncDatabase(paths.goals)
    db.prepare('UPDATE goal_proposals SET suggestion_id = NULL, why = ? WHERE id = ?').run(why, id)
    db.close()
    await journey.minute()
    expect(stateOf(id)).toBe('presented')
    expect(goals.proposalOfSuggestion('docs', suggestion.id)?.id).toBe(together ? id : undefined)
  })
})

it('settles just the suggestion a proposal mirrors, in the briefing too', async () => {
  const world = await briefed()
  const other = journey.runtime.lookAround.update('docs', (state) => {
    const again = { ...suggested, title: 'Update the setup guides', link: `${LINK}3` }
    const next = suggest(beginRun(state, 'look-2', on(1, 9)), 'look-2', again, on(1, 9))
    return { state: next.state, result: next.outcome }
  })
  await journey.respond(world.mirrored, 'accept', 'docs')
  expect(suggestionIs(world.suggestionId)).toBe('started')
  expect(other.ok && suggestionIs(other.suggestion.id)).toBe('open')
})

it('shows both on one row to begin with', async () => {
  const world = await briefed()
  expect(briefingsIn(journey)[0]!.rows[0]).toMatchObject({
    id: world.mirrored,
    also: [{ id: world.twin, botName: 'Api' }]
  })
})
