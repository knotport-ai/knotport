// What an owner did on the item that carries a proposal is theirs. Whatever Knotport finds out about the
// proposal then, from GitHub or from another item, it leaves that item open and only says so on it.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { on, openJourney, type Journey } from './goal-journey.test-fixture'
import { closedOnGitHub } from './goal-journey-github.test-fixture'
import { journeyEdges } from './goal-journey-host.test-fixture'
import { bot, itemsIn, suggestsIn, worksOn } from './goal-rollup-journey.test-fixture'
import { readOpenItems } from './goal-open-work'

let journey: Journey
afterEach(() => {
  vi.restoreAllMocks()
  journey.close()
})

const PULL = 'https://github.com/acme/api/pull/12'
const owner = { kind: 'owner' } as const

/** A proposal about a pull request, asking on an item of its own bot. */
async function asked(): Promise<{ id: string; uid: string }> {
  journey = openJourney([bot('api'), bot('docs')])
  await journey.minute()
  await suggestsIn(journey, 'api', { title: 'Review the lease fix', link: PULL })
  await journey.at(on(1, 9, 1))
  const [item] = itemsIn(journey, 'api')
  expect(item).toMatchObject({ status: 'needs_you' })
  return { id: journey.goals.proposalsOfItems([item!.uid])[0]!.id, uid: item!.uid }
}

const says = (uid: string, text: string): void => {
  journey.items.ownerComment(uid, text, owner)
}
const asksAgain = (uid: string): void => {
  const options = [{ label: 'The first' }, { label: 'The second' }]
  journey.items.set(
    uid,
    {
      status: 'needs_you',
      intent: 'decision',
      ask: { intent: 'decision', questions: [{ prompt: 'Which one?', options }] }
    },
    { kind: 'bot', botId: 'api', chatId: 'home-api' }
  )
}
/** Everything an owner does on an item that keeps it theirs, while the proposal still waits. */
const ACTS = {
  'put it off': (uid) => {
    const item = journey.items.get(uid)!
    journey.items.ownerSnooze(
      { items: [{ uid, othersLastEventId: item.lastEventId }], until: on(3, 10) },
      owner
    )
  },
  'wrote on it, and it asked again': (uid) => {
    says(uid, 'Which part of it?')
    asksAgain(uid)
  },
  'moved it on, and it asked again': (uid) => {
    journey.items.ownerStatus({ uids: [uid], to: 'waiting', note: 'The release' }, owner)
    asksAgain(uid)
  },
  'handed it to another bot': (uid) => {
    journey.items.reassign(
      uid,
      { kind: 'bot', botId: 'docs', name: 'Docs', chatId: 'home-docs' },
      owner
    )
  }
} satisfies Record<string, (uid: string) => void>
const acts = Object.entries(ACTS)

const comments = (uid: string): string[] =>
  journey.items
    .events(uid, 0, 100)
    .filter(({ kind, actor }) => kind === 'commented' && actor.kind !== 'owner')
    .map(({ data }) => String(data.text))

/** Neither the item nor the proposal went, and the item says once why it might have. */
function leftOpen({ id, uid }: { id: string; uid: string }, why: string): void {
  expect(journey.items.get(uid)!.status).toBe('needs_you')
  expect(journey.goals.proposal(id)).toMatchObject({ state: 'presented', itemUid: uid })
  expect(comments(uid).filter((text) => text.includes(why))).toEqual([
    expect.stringContaining('You acted on this item, so it stays open.')
  ])
}

describe.each(acts)('an item whose owner %s', (_what, act) => {
  it('stays when what it is about is merged', async () => {
    const at = await asked()
    act(at.uid)
    closedOnGitHub('acme/api', 12, on(1, 10), { merged: true })
    await journey.at(on(1, 10, 30))
    await journey.at(on(1, 11))
    leftOpen(at, 'acme/api#12 was merged.')
  })

  it('stays when another item takes the same up', async () => {
    const at = await asked()
    act(at.uid)
    worksOn(journey, 'docs', 'Review the lease', [{ kind: 'url', ref: PULL }])
    await journey.at(on(1, 9, 30))
    await journey.at(on(1, 9, 31))
    leftOpen(at, 'Something already open covers this.')
  })

  it('stays when that happens while GitHub is being asked', async () => {
    const at = await asked()
    closedOnGitHub('acme/api', 12, on(1, 10), { merged: true })
    const answers = journeyEdges.githubAnswers
    const get = answers.get.bind(answers)
    let acted = false
    vi.spyOn(answers, 'get').mockImplementation((what) => {
      if (!acted && what === 'acme/api/issues/12') {
        acted = true
        act(at.uid)
      }
      return get(what)
    })
    await journey.at(on(1, 10, 30))
    expect(acted).toBe(true)
    expect(journey.items.get(at.uid)!.status).toBe('needs_you')
    expect(journey.goals.proposal(at.id)).toMatchObject({ state: 'presented', itemUid: at.uid })
    await journey.at(on(1, 11))
    leftOpen(at, 'acme/api#12 was merged.')
  })
})

describe('the goal store, told that an owner acted on an item', () => {
  const versions = (uid: string) => ({ [uid]: null })
  /** Left as it was, not ended and brought back: nothing in between reads it as gone. */
  const untold = ({ id, uid }: { id: string; uid: string }): void =>
    expect(journey.goals.proposal(id)).toMatchObject({
      state: 'presented',
      itemUid: uid,
      retireOwed: false
    })

  it('ends nothing about what was settled', async () => {
    const at = await asked()
    const settled = { settledAt: on(1, 10), versions: versions(at.uid) }
    expect(journey.goals.endSettledProposals([at.id], { note: 'It was merged.' }, settled)).toEqual(
      { ended: [], kept: [expect.objectContaining({ id: at.id })] }
    )
    untold(at)
  })

  it('ends nothing for another item on the same', async () => {
    const at = await asked()
    worksOn(journey, 'docs', 'Review the lease', [{ kind: 'url', ref: PULL }])
    const open = (await readOpenItems(journey.runtime))!
    expect(journey.goals.endTakenProposals(open, versions(at.uid), 'It is covered.')).toEqual({
      ended: [],
      kept: [expect.objectContaining({ id: at.id })]
    })
    untold(at)
  })
})

it.each(acts.filter(([what]) => !what.startsWith('handed')))(
  'is not ended by a yes on its card for what covers it, once its owner %s',
  async (_what, act) => {
    const { id, uid } = await asked()
    act(uid)
    worksOn(journey, 'docs', 'Review the lease', [{ kind: 'url', ref: PULL }])
    await expect(journey.respond(id, 'accept', 'api')).rejects.toMatchObject({
      data: { botFailure: { code: 'proposalCovered', params: { title: 'Review the lease' } } }
    })
    expect(journey.goals.proposal(id)).toMatchObject({ state: 'presented', itemUid: uid })
    expect(journey.items.get(uid)).toMatchObject({ status: 'needs_you' })
  }
)

it('is not started by a yes on its card once the item is another bot’s', async () => {
  const { id, uid } = await asked()
  ACTS['handed it to another bot'](uid)
  const taken = vi.spyOn(journey.goals, 'respond')
  await expect(journey.respond(id, 'accept', 'api')).rejects.toMatchObject({
    data: { botFailure: { code: 'proposalItemMoved' } }
  })
  // Refused before it counts as a yes, not taken back after.
  expect(taken).not.toHaveBeenCalled()
  expect(journey.goals.proposal(id)).toMatchObject({ state: 'presented', itemUid: uid })
  expect(journey.items.get(uid)).toMatchObject({ status: 'needs_you', ownerBotId: 'docs' })
})

it('closes an item nobody touched, so only what an owner did keeps one', async () => {
  const { id, uid } = await asked()
  closedOnGitHub('acme/api', 12, on(1, 10), { merged: true })
  await journey.at(on(1, 10, 30))
  expect(journey.items.get(uid)!.status).toBe('canceled')
  expect(journey.goals.proposal(id)!.state).toBe('withdrawn')
})

it('stays when its bot takes the proposal back after its owner wrote on it', async () => {
  const { id, uid } = await asked()
  says(uid, 'Which part of it?')
  asksAgain(uid)
  await expect(
    journey.call(
      'bots.proposals.withdraw',
      { callerSessionId: 'home-api', proposalId: id, reason: 'It changed.' },
      { kind: 'local-cli' }
    )
  ).rejects.toThrow(/owner/)
  expect(journey.items.get(uid)!.status).toBe('needs_you')
  expect(journey.goals.proposal(id)!.state).toBe('presented')
})
