// The item that asked before a briefing did, and the one a yes starts: neither is closed, claimed or
// lost against what its owner does at the same moment.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GOAL_ANSWERS } from '../../../shared/bots/bot-goal-answers'
import type { GoalProposalView } from '../../../shared/bots/bot-goal-views'
import type { BotItemOwnerActor } from '../bot-items-input'
import { journeyEdges } from './goal-journey-host.test-fixture'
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
import { settleMovingItems } from './goal-briefed-item'
import type { GoalStoreRemote } from './goal-store-ops'

const OWNER: BotItemOwnerActor = { kind: 'owner' }
let journey: Journey
afterEach(() => {
  vi.restoreAllMocks()
  journey.close()
})

/** Docs asked in its own chat, on an item, and there is a Superagent from now on. */
async function askedBefore(...rest: [string, string][]) {
  const chief = superagent({ paused: true })
  journey = openJourney([chief, bot('docs'), bot('api')])
  const id = proposesIn(journey, 'docs', 'Update the setup guide')
  rest.forEach(([botId, title]) => proposesIn(journey, botId, title))
  await journey.at(on(1, 8, 1))
  const item = itemsIn(journey, 'docs').find(({ title }) => title === 'Update the setup guide')
  expect(item).toMatchObject({ status: 'needs_you' })
  chief.paused = false
  return { id, uid: item!.uid }
}
const says = (uid: string, text: string, plain = true) =>
  journey.items.ownerComment(uid, text, OWNER, [], undefined, `said:${text}`, undefined, plain)
/** A yes pressed on the card of the briefing that has it. */
const onTheCard = (proposalId: string, botId = 'docs', covers: string[] = []) =>
  journey.call<{ handled: boolean }>('bots.proposals.respond', {
    botId,
    proposalId,
    response: 'accept',
    covers,
    rollupId: journey.goals.proposal(proposalId)!.rollupId
  })
const statusOf = (uid: string) => journey.items.get(uid)!.status
/** Does something the moment after a briefing took its proposals, before any item is closed. */
function justAfterTaking(act: () => void): void {
  opensWith(async (open, ...opening) => {
    const made = await open(...opening)
    if (made) {
      act()
    }
    return made
  })
}
/** Does something at that same moment, and has its error be the test's. */
async function duringTheMove(act: () => Promise<void>): Promise<void> {
  let failed: unknown
  opensWith(async (open, ...opening) => {
    const made = await open(...opening)
    await act().catch((error: unknown) => {
      failed = error
    })
    return made
  })
  await journey.at(on(1, 9))
  if (failed) {
    throw failed
  }
}
/** Shows two as one; the first briefing under a new Superagent is arranged by nobody. */
const withTogether =
  (keep: string, ...also: string[]): Parameters<typeof opensWith>[0] =>
  (open, opening, now) => {
    const { rows } = opening.draft
    const lead = rows.find(({ title }) => title === keep)!
    const same = rows.filter(({ title }) => also.includes(title))
    const rest = rows.filter((row) => row !== lead && !same.includes(row))
    return open(
      { ...opening, draft: { ...opening.draft, rows: [{ ...lead, also: same }, ...rest] } },
      now
    )
  }
/** Something that waits until it is let go on. */
function hold() {
  let goOn = (): void => {}
  const held = new Promise<void>((resolve) => {
    goOn = resolve
  })
  return { held, goOn: () => goOn() }
}
type Opens = GoalStoreRemote['openRollup']
/** Puts `opens` before what opens a briefing; gives back a way to take it out again. */
function opensWith(opens: (open: Opens, ...opening: Parameters<Opens>) => ReturnType<Opens>) {
  const { goals } = journey.runtime
  const open = goals.openRollup
  Object.assign(goals, { openRollup: (...opening: Parameters<Opens>) => opens(open, ...opening) })
  return () => Object.assign(goals, { openRollup: open })
}

describe('an item that asked before the briefing', () => {
  it('takes no yes in the moment it goes, and wakes nobody: the briefing has it now', async () => {
    const { id, uid } = await askedBefore(['api', 'Fix the slow query'])
    await duringTheMove(async () => {
      expect(journey.goals.proposal(id)).toMatchObject({ retireOwed: true })
      await expect(
        journey.call('bots.items.owner.comment', { item: uid, text: 'Go ahead' })
      ).rejects.toThrow(/^Item \d+ is canceled\.$/)
    })
    expect(statusOf(uid)).toBe('canceled')
    expect(await journey.mailOf(uid)).toEqual({ delivered: 0, owed: 0 })
    expect(journey.goals.proposal(id)).toMatchObject({ state: 'presented', itemUid: null })
    expect(await onTheCard(id)).toMatchObject({ handled: false })
    expect(itemsIn(journey, 'docs').filter(({ status }) => status === 'working')).toHaveLength(1)
  })

  it('stays with its owner’s conversation, however long ago in it they wrote', async () => {
    const { id, uid } = await askedBefore()
    const actor = { kind: 'bot', botId: 'docs', chatId: 'home-docs' } as const
    for (let line = 0; line < 210; line += 1) {
      journey.items.comment(uid, `Looked at page ${line}.`, actor)
    }
    says(uid, 'Which guide is this?')
    for (let line = 0; line < 210; line += 1) {
      journey.items.comment(uid, `Looked again at page ${line}.`, actor)
    }
    await journey.at(on(1, 9))
    expect(statusOf(uid)).toBe('needs_you')
    expect(briefingsIn(journey)).toEqual([])
    expect(journey.goals.proposal(id)).toMatchObject({ itemUid: uid, rollupId: null })
  })

  it.each([
    ['wrote on it', (uid: string) => void says(uid, 'Which guide is this?')],
    [
      'put it off',
      (uid: string) =>
        void journey.items.ownerSnooze(
          {
            items: [{ uid, othersLastEventId: journey.items.get(uid)!.lastEventId }],
            until: on(3, 9)
          },
          OWNER
        )
    ]
  ])('stays open when its owner %s just as a briefing took it', async (_what, act) => {
    const { id, uid } = await askedBefore(['api', 'Fix the slow query'])
    justAfterTaking(() => act(uid))
    await journey.at(on(1, 9))
    expect(statusOf(uid)).toBe('needs_you')
    // The move is undone for that one alone: its item carries it, as if no briefing had taken it.
    expect(journey.goals.proposal(id)).toMatchObject({
      state: 'presented',
      itemUid: uid,
      rollupId: null,
      retiredItemUid: null,
      retireOwed: false
    })
    expect(itemsIn(journey, 'api')).toMatchObject([{ status: 'canceled' }])
    expect(journey.goals.briefedProposals(SUPERAGENT)).toMatchObject([{ botId: 'api' }])
    await journey.until(on(1, 10))
    expect(statusOf(uid)).toBe('needs_you')
  })

  it('counts the answer its owner gave on it just as a briefing took it', async () => {
    const { id, uid } = await askedBefore()
    justAfterTaking(() => says(uid, 'Go ahead', false))
    await journey.at(on(1, 9))
    expect(journey.goals.proposal(id)).toMatchObject({ state: 'accepted', itemUid: uid })
    expect(statusOf(uid)).toBe('working')
    expect(itemsIn(journey, 'docs')).toHaveLength(1)
  })

  it('starts it once when a briefing took it while that answer was being read', async () => {
    const { id, uid } = await askedBefore()
    const { goals, botItems } = journey.runtime
    const { held, goOn } = hold()
    const answer = goals.respond
    const answering = vi.fn(async (...given: Parameters<typeof answer>) => {
      await held
      return answer(...given)
    })
    Object.assign(goals, { respond: answering })
    let taken: unknown
    opensWith(async (open, ...opening) => {
      says(uid, 'Go ahead', false)
      botItems.changed([journey.items.get(uid)!])
      await vi.waitFor(() => expect(answering).toHaveBeenCalledOnce())
      const made = await open(...opening)
      goOn()
      await journey.settle()
      taken = journey.goals.proposal(id)
      return made
    })
    await journey.at(on(1, 9))
    // It was read from an item that carried it no more, so it was left for when that one is let go.
    expect(taken).toMatchObject({
      state: 'presented',
      itemUid: null,
      retiredItemUid: uid,
      startOwed: false
    })
    await journey.at(on(1, 9, 1))
    expect(journey.goals.proposal(id)).toMatchObject({
      state: 'accepted',
      itemUid: uid,
      startOwed: false,
      retireOwed: false
    })
    expect(itemsIn(journey, 'docs')).toMatchObject([{ uid, status: 'working' }])
    expect(journey.goals.owedFeedback('docs').map(({ kind }) => kind)).toEqual(['accepted'])
  })

  it('keeps it in the briefing that closed its item while that item was being read', async () => {
    const { id, uid } = await askedBefore()
    const { goals, botItems } = journey.runtime
    const { held, goOn } = hold()
    const read = goals.proposalsOfItems
    const reading = vi.fn(async (uids: readonly string[]) => {
      const found = await read(uids)
      await held
      return found
    })
    Object.assign(goals, { proposalsOfItems: reading })
    opensWith(async (open, ...opening) => {
      botItems.changed([journey.items.get(uid)!])
      await vi.waitFor(() => expect(reading).toHaveBeenCalledOnce())
      await journey.settle()
      return open(...opening)
    })
    await journey.at(on(1, 9))
    expect(statusOf(uid)).toBe('canceled')
    goOn()
    await journey.settle()
    expect(journey.goals.proposal(id)).toMatchObject({ state: 'presented' })
    expect(await onTheCard(id)).toMatchObject({ handled: false })
  })

  it('starts it once when its owner answered it there and then on the card', async () => {
    const { id, uid } = await askedBefore()
    await duringTheMove(async () => {
      says(uid, 'Go ahead', false)
      expect(await onTheCard(id)).toMatchObject({ handled: true })
    })
    expect(journey.goals.proposal(id)).toMatchObject({ state: 'accepted', itemUid: uid })
    expect(itemsIn(journey, 'docs')).toMatchObject([{ uid, status: 'working' }])
    expect(journey.goals.owedFeedback('docs').map(({ kind }) => kind)).toEqual(['accepted'])
  })

  it('leaves it to that item when its owner only wrote there, and starts it on that one', async () => {
    const { id, uid } = await askedBefore()
    await duringTheMove(async () => {
      says(uid, 'Which guide is this?')
      // The card it was pressed on has it no more.
      await expect(onTheCard(id)).rejects.toThrow(/not in this briefing/)
      expect(journey.goals.proposal(id)).toMatchObject({ state: 'presented', itemUid: uid })
      // Its Goals page still does.
      await journey.respond(id, 'accept', 'docs')
    })
    expect(journey.goals.proposal(id)).toMatchObject({ state: 'accepted', itemUid: uid })
    expect(itemsIn(journey, 'docs')).toMatchObject([{ uid, status: 'working' }])
  })

  it('starts it once when its owner answered it there and then confirmed a plan with it', async () => {
    const { id, uid } = await askedBefore(['api', 'Fix the slow query'])
    let outcome = ''
    await duringTheMove(async () => {
      const { planId } = await journey.call<{ planId: string }>(
        'cos.proposals.plan',
        { callerSessionId: `home-${SUPERAGENT}`, accept: [id] },
        { kind: 'local-cli' }
      )
      says(uid, 'Go ahead', false)
      const confirmed = await journey.call<{ outcome: string }>('bots.proposals.confirmPlan', {
        botId: SUPERAGENT,
        planId
      })
      outcome = confirmed.outcome
    })
    expect(outcome).toBe('changed')
    expect(itemsIn(journey, 'docs')).toMatchObject([{ uid, status: 'working' }])
  })

  it('starts it once when its owner answered it there, and another bot’s of the same on the card', async () => {
    const { id, uid } = await askedBefore(['api', 'Rewrite the setup guide'])
    const same = journey.goals
      .listProposals('api')
      .find(({ title }) => title === 'Rewrite the setup guide')!
    opensWith(withTogether('Update the setup guide', 'Rewrite the setup guide'))
    await duringTheMove(async () => {
      says(uid, 'Go ahead', false)
      await journey.respond(same.id, 'accept', 'api', [id])
    })
    expect(itemsIn(journey, 'docs')).toMatchObject([{ uid, status: 'working' }])
    // The other one was not answered: what its owner saw beside it had already started.
    expect(journey.goals.proposal(same.id)!.state).toBe('presented')
    expect(itemsIn(journey, 'api').filter(({ status }) => status === 'working')).toEqual([])
  })

  describe('answered there while another bot’s of the same is on the card', () => {
    const askedOfTwo = async (
      keep = 'Update the setup guide',
      also = 'Rewrite the setup guide'
    ) => {
      const asked = await askedBefore(
        ['api', 'Rewrite the setup guide'],
        ['api', 'Fix the slow query']
      )
      opensWith(withTogether(keep, also))
      const [same, other] = ['Rewrite the setup guide', 'Fix the slow query'].map(
        (title) => journey.goals.listProposals('api').find((entry) => entry.title === title)!.id
      )
      return { ...asked, same: same!, other: other! }
    }
    const accepts = (proposalId: string, covers: string[]) => onTheCard(proposalId, 'api', covers)
    const working = (botId: string) =>
      itemsIn(journey, botId).filter(({ status }) => status === 'working')

    it('waits until what was said there is read, and starts nothing twice', async () => {
      const { id, uid, same } = await askedOfTwo()
      const { goals } = journey.runtime
      const read = goals.proposalsOfItems
      const { held, goOn } = hold()
      Object.assign(goals, {
        proposalsOfItems: async (uids: readonly string[]) => {
          await held
          return read(uids)
        }
      })
      await duringTheMove(async () => {
        says(uid, 'Go ahead', false)
        const reading = settleMovingItems(journey.runtime, [id])
        await vi.waitFor(() => expect(journey.goals.proposal(id)!.itemUid).toBe(uid))
        // The item carries it again, and nobody has read the answer on it yet.
        let answered = false
        const answering = accepts(same, [id]).finally(() => {
          answered = true
        })
        await journey.settle()
        expect(answered).toBe(false)
        expect(journey.goals.proposal(same)!.state).toBe('presented')
        goOn()
        await reading
        expect(await answering).toMatchObject({ handled: true })
      })
      expect(journey.goals.proposal(id)).toMatchObject({ state: 'accepted', retireOwed: false })
      expect(working('docs')).toMatchObject([{ uid }])
      expect(journey.goals.proposal(same)!.state).toBe('presented')
      expect(working('api')).toEqual([])
    })

    it('is held to it though reading it failed, until a later minute read it', async () => {
      const { id, uid, same } = await askedOfTwo()
      const failing = vi.spyOn(journey.items, 'eventsBefore').mockImplementation(() => {
        throw new Error('disk busy')
      })
      justAfterTaking(() => says(uid, 'Go ahead', false))
      await journey.at(on(1, 9))
      // All of it is in the file, so another run of the app would find it so, too.
      expect(journey.goals.proposal(id)).toMatchObject({
        state: 'presented',
        itemUid: uid,
        retireOwed: true
      })
      await expect(accepts(same, [id])).rejects.toThrow(/could not be read/)
      // Nor when the other is not named, as where it was not shown.
      await expect(accepts(same, [])).rejects.toThrow(/still moving/)
      // Nor does another Superagent's briefing take either of them from this one.
      const rows = [
        { id, botId: 'docs', botName: 'Docs', title: 'Update the setup guide' },
        { id: same, botId: 'api', botName: 'Api', title: 'Rewrite the setup guide' }
      ]
      const opened = journey.goals.openRollup({
        botId: 'chief-2',
        slot: '2026-06-11:morning',
        sessionId: null,
        alerts: false,
        draft: { ...briefingsIn(journey)[0]!, rows, more: [], filtered: [] },
        standsFor: []
      })
      expect(opened).toBeNull()
      expect(working('api')).toEqual([])

      failing.mockRestore()
      await journey.at(on(1, 9, 1))
      expect(journey.goals.proposal(id)).toMatchObject({
        state: 'accepted',
        itemUid: uid,
        rollupId: null,
        retireOwed: false
      })
      expect(await accepts(same, [id])).toMatchObject({ handled: true })
      expect(working('docs')).toMatchObject([{ uid }])
      expect(working('api')).toEqual([])
    })

    it('stays with it when the Superagent stops, until what was said there is read', async () => {
      const { id, uid, same, other } = await askedOfTwo()
      const failing = vi.spyOn(journey.items, 'eventsBefore').mockImplementation(() => {
        throw new Error('disk busy')
      })
      justAfterTaking(() => says(uid, 'Go ahead', false))
      await journey.at(on(1, 9))
      await journey.changeBot(SUPERAGENT, { paused: true })
      await journey.at(on(1, 9, 1))
      await journey.at(on(1, 9, 2))
      const asking = () =>
        itemsIn(journey, 'api')
          .filter(({ status }) => status === 'needs_you')
          .map(({ title }) => title)
      // What nothing else said goes back to its bot at once.
      expect(journey.goals.proposal(other)).toMatchObject({ rollupId: null })
      expect(asking()).toEqual(['Fix the slow query'])
      expect(journey.goals.proposal(same)).toMatchObject({
        state: 'presented',
        rollupId: expect.any(String),
        mergedInto: id,
        itemUid: null
      })
      await expect(journey.respond(same, 'accept', 'api')).rejects.toThrow(/still moving/)

      failing.mockRestore()
      await journey.at(on(1, 9, 3))
      await journey.at(on(1, 9, 4))
      expect(journey.goals.proposal(id)).toMatchObject({ state: 'accepted', itemUid: uid })
      expect(journey.goals.proposal(same)).toMatchObject({
        state: 'presented',
        rollupId: null,
        mergedInto: null
      })
      expect(asking().toSorted()).toEqual(['Fix the slow query', 'Rewrite the setup guide'])
      expect(working('docs')).toMatchObject([{ uid }])
      expect(working('api')).toEqual([])
    })

    it('goes back after it when their card could not be written', async () => {
      const { id, uid, same } = await askedOfTwo(
        'Rewrite the setup guide',
        'Update the setup guide'
      )
      const { goals } = journey.runtime
      const itemRead = goals.itemRead
      Object.assign(goals, {
        itemRead: async () => {
          throw new Error('disk busy')
        }
      })
      justAfterTaking(() => says(uid, 'Go ahead', false))
      journeyEdges.chatsTake = false
      await journey.at(on(1, 9))
      await journey.at(on(1, 9, 31))
      expect(journey.goals.proposal(id)).toMatchObject({ state: 'accepted', retireOwed: true })
      expect(journey.goals.proposal(same)).toMatchObject({ rollupId: expect.any(String) })
      Object.assign(goals, { itemRead })
      await journey.at(on(1, 9, 32))
      await journey.at(on(1, 9, 33))
      expect(journey.goals.proposal(same)).toMatchObject({ state: 'presented', rollupId: null })
      expect(journey.goals.proposal(same)!.itemUid).not.toBeNull()
    })

    it('goes back though what was said there was read only midway through that', async () => {
      const { id, same } = await askedOfTwo()
      const uid = journey.goals.proposal(same)!.itemUid!
      const { goals } = journey.runtime
      const { itemRead, returnFromRollup } = goals
      let readable = false
      Object.assign(goals, {
        itemRead: async (...given: Parameters<typeof itemRead>) => {
          if (!readable) {
            throw new Error('disk busy')
          }
          return itemRead(...given)
        },
        // Docs is asked first, while Api's item can't be settled yet. It can be from then on.
        returnFromRollup: async (...given: Parameters<typeof returnFromRollup>) => {
          const returned = await returnFromRollup(...given)
          readable = true
          return returned
        }
      })
      justAfterTaking(() => says(uid, 'Go ahead', false))
      journeyEdges.chatsTake = false
      await journey.at(on(1, 9))
      const { rollupId } = journey.goals.proposal(id)!
      await journey.at(on(1, 9, 31))
      expect(journey.goals.proposal(same)).toMatchObject({ state: 'accepted', retireOwed: false })
      // Nothing holds it any more, and it is still on the card nobody was sent.
      expect(journey.goals.proposal(id)).toMatchObject({ state: 'presented', rollupId })
      expect(journey.goals.undeliveredRollups()).toMatchObject([{ id: rollupId }])
      await journey.at(on(1, 9, 32))
      expect(journey.goals.proposal(id)).toMatchObject({ state: 'presented', rollupId: null })
      expect(journey.goals.proposal(id)!.itemUid).not.toBeNull()
      expect(journey.goals.undeliveredRollups()).toEqual([])
    })

    it.each(['reading it failed', 'it could not be marked as read'])(
      'stays with one that started there though the one shown for both left: %s',
      async (failure) => {
        const { id, uid } = await askedBefore(
          ['api', 'Rewrite the setup guide'],
          ['api', 'Refresh the setup guide']
        )
        opensWith(
          withTogether(
            'Update the setup guide',
            'Rewrite the setup guide',
            'Refresh the setup guide'
          )
        )
        const [begun, third] = ['Rewrite the setup guide', 'Refresh the setup guide'].map((title) =>
          journey.goals.listProposals('api').find((entry) => entry.title === title)!
        )
        const { goals } = journey.runtime
        const { itemRead } = goals
        const read = journey.items.eventsBefore.bind(journey.items)
        const failing = new Set([id, begun!.id])
        vi.spyOn(journey.items, 'eventsBefore').mockImplementation((item, ...rest) => {
          const unread = failure === 'reading it failed' && failing.has(begun!.id)
          if (unread && item === begun!.itemUid) {
            throw new Error('disk busy')
          }
          return read(item, ...rest)
        })
        Object.assign(goals, {
          itemRead: async (...given: Parameters<typeof itemRead>) => {
            if (failing.has(given[0])) {
              throw new Error('disk busy')
            }
            return itemRead(...given)
          }
        })
        justAfterTaking(() => {
          says(uid, 'Which guide is this?')
          says(begun!.itemUid!, 'Go ahead', false)
        })
        await journey.at(on(1, 9))
        // By the time the one shown for both leaves, the other was read as far as it can be.
        failing.delete(id)
        await journey.at(on(1, 9, 1))
        expect(journey.goals.proposal(id)).toMatchObject({ rollupId: null, retireOwed: false })
        expect(journey.goals.proposal(begun!.id)).toMatchObject({
          state: failure === 'reading it failed' ? 'presented' : 'accepted',
          retireOwed: true
        })
        await expect(accepts(third!.id, [])).rejects.toThrow(/still moving/)
        await journey.changeBot(SUPERAGENT, { paused: true })
        await journey.at(on(1, 9, 2))
        await journey.at(on(1, 9, 3))
        expect(journey.goals.proposal(third!.id)).toMatchObject({
          state: 'presented',
          rollupId: expect.any(String),
          itemUid: null
        })

        failing.clear()
        await journey.at(on(1, 9, 4))
        await journey.at(on(1, 9, 5))
        expect(journey.goals.proposal(begun!.id)).toMatchObject({
          state: 'accepted',
          retireOwed: false
        })
        expect(journey.goals.proposal(third!.id)).toMatchObject({
          state: 'presented',
          rollupId: null,
          mergedInto: null
        })
        expect(working('api')).toMatchObject([{ uid: begun!.itemUid }])
      }
    )

    it('lets an item nobody touched go first, whether its answer names that one or not', async () => {
      const { uid, same } = await askedOfTwo()
      await duringTheMove(async () => {
        expect(await accepts(same, [])).toMatchObject({ handled: false })
        expect(statusOf(uid)).toBe('canceled')
      })
      expect(working('api')).toHaveLength(1)
    })

    it('checks each one its answer names, in whichever row that is', async () => {
      const { id, uid, other } = await askedOfTwo()
      const close = journey.items.closeUntouched.bind(journey.items)
      const closing = vi.spyOn(journey.items, 'closeUntouched')
      closing.mockImplementation((item, ...rest) => {
        if (item === uid) {
          throw new Error('disk busy')
        }
        return close(item, ...rest)
      })
      await journey.at(on(1, 9))
      await expect(accepts(other, [id])).rejects.toThrow(/still moving/)
      expect(journey.goals.proposal(other)!.state).toBe('presented')
      closing.mockRestore()
      expect(await accepts(other, [id])).toMatchObject({ handled: false })
    })
  })

  it('takes no answer on the card while the item can’t be let go, and one once it is', async () => {
    const { id, uid } = await askedBefore()
    const closing = vi.spyOn(journey.items, 'closeUntouched').mockImplementation(() => {
      throw new Error('disk busy')
    })
    await journey.at(on(1, 9))
    expect(statusOf(uid)).toBe('needs_you')
    const { planId } = await journey.call<{ planId: string }>(
      'cos.proposals.plan',
      { callerSessionId: `home-${SUPERAGENT}`, accept: [id] },
      { kind: 'local-cli' }
    )
    const confirms = () =>
      journey.call<{ outcome: string }>('bots.proposals.confirmPlan', { botId: SUPERAGENT, planId })
    await expect(journey.respond(id, 'accept', 'docs')).rejects.toThrow(/still moving/)
    await expect(confirms()).rejects.toThrow(/still moving/)
    expect(journey.goals.proposal(id)!.state).toBe('presented')
    expect(itemsIn(journey, 'docs')).toHaveLength(1)
    closing.mockRestore()
    expect((await confirms()).outcome).toBe('confirmed')
    expect(
      itemsIn(journey, 'docs')
        .map(({ status }) => status)
        .toSorted()
    ).toEqual(['canceled', 'working'])
  })

  it('gives the ones it stood for a briefing of their own', async () => {
    const { uid } = await askedBefore(
      ['api', 'Rewrite the setup guide'],
      ['api', 'Fix the slow query'],
      ['docs', 'Fix a typo']
    )
    justAfterTaking(() => says(uid, 'Which guide is this?'))
    const asBefore = opensWith(withTogether('Update the setup guide', 'Rewrite the setup guide'))
    await journey.at(on(1, 9))
    asBefore()
    expect(statusOf(uid)).toBe('needs_you')
    await journey.at(on(1, 13, 1))
    expect(briefingsIn(journey).at(-1)!.rows).toMatchObject([{ title: 'Rewrite the setup guide' }])
    expect(briefingsIn(journey).at(-1)!.rows[0]).not.toHaveProperty('also')
  })
})

describe('the item a yes starts', () => {
  const briefed = async () => {
    journey = openJourney([superagent(), bot('docs')])
    const id = proposesIn(journey, 'docs', 'Update the setup guide')
    await journey.at(on(1, 8, 1))
    return id
  }
  const answers = async (id: string) =>
    (
      await journey.call<{ proposal: GoalProposalView }>('bots.proposals.respond', {
        botId: 'docs',
        proposalId: id,
        response: 'accept'
      })
    ).proposal
  const reads = async (id: string) =>
    (
      await journey.call<{ proposals: GoalProposalView[] }>('bots.proposals.list', {
        botId: 'docs',
        ids: [id]
      })
    ).proposals[0]

  it('is said to have started only once it is there', async () => {
    const id = await briefed()
    // The answer is stored, and nothing made yet.
    journey.goals.respond('docs', id, 'accept', { kind: 'owner', device: 'desktop' }, false)
    expect(await reads(id)).toMatchObject({ state: 'accepted', start: 'starting' })
    await journey.at(on(1, 8, 2))
    expect(await reads(id)).not.toHaveProperty('start')
    expect(itemsIn(journey, 'docs')).toMatchObject([{ status: 'working' }])
  })

  it('says it could not start yet, is tried again by itself, and tells every client when it is there', async () => {
    const id = await briefed()
    const make = vi.spyOn(journey.items, 'startFor').mockImplementation(() => {
      throw new Error('disk full')
    })
    // The answer is kept, so it is no error to whoever pressed it.
    expect(await answers(id)).toMatchObject({ state: 'accepted', start: 'failed' })
    await journey.at(on(1, 8, 2))
    expect(await reads(id)).toMatchObject({ start: 'failed' })
    expect(itemsIn(journey, 'docs')).toEqual([])

    make.mockRestore()
    const changed = vi.spyOn(journey.runtime, 'notifyBotsChanged')
    await journey.at(on(1, 8, 3))
    expect(itemsIn(journey, 'docs')).toMatchObject([{ status: 'working' }])
    expect(await reads(id)).not.toHaveProperty('start')
    expect(changed.mock.calls.flatMap(([change]) => change?.botIds ?? [])).toContain('docs')
    // Once started, later minutes leave it be.
    changed.mockClear()
    await journey.at(on(1, 8, 4))
    expect(changed).not.toHaveBeenCalled()
    expect(itemsIn(journey, 'docs')).toHaveLength(1)
  })
})

describe('a yes that could not start at once', () => {
  const phone = [
    { kind: 'paired-device', deviceId: 'phone-1' },
    { pairedDeviceId: 'phone-1', callerScope: { kind: 'mobile' } }
  ] as const
  const itemSays = () => {
    const [item, ...rest] = itemsIn(journey, 'docs')
    expect(rest).toEqual([])
    return journey.items
      .events(item!.uid, 0, 50)
      .filter(({ kind, actor }) => kind === 'commented' && actor.kind === 'owner')
      .map(({ actor, data }) => ({ actor, text: data.text }))
  }

  it.each([
    ['accept', {}],
    ['auto_draft_next', { allowDrafts: true }]
  ] as const)('keeps "%s" and who said it for when it can', async (response, more) => {
    journey = openJourney([superagent(), bot('docs')])
    const id = proposesIn(journey, 'docs', 'Update the setup guide')
    await journey.at(on(1, 8, 1))
    const make = vi.spyOn(journey.items, 'startFor').mockImplementation(() => {
      throw new Error('disk full')
    })
    const answer = { botId: 'docs', proposalId: id, response, ...more }
    await journey.call('bots.proposals.respond', answer, ...phone)
    expect(itemsIn(journey, 'docs')).toEqual([])
    make.mockRestore()
    // Another run of the app would find it so, too: all of it is in the file.
    await journey.at(on(1, 8, 2))
    expect(itemSays()).toEqual([
      { actor: { kind: 'owner', device: 'phone-1' }, text: GOAL_ANSWERS[response] }
    ])
    expect(journey.goals.proposal(id)).toMatchObject({ startOwed: false, startAnswer: null })
  })

  it('keeps them of a plan’s line, too', async () => {
    journey = openJourney([superagent(), bot('docs')])
    const id = proposesIn(journey, 'docs', 'Update the setup guide')
    await journey.at(on(1, 8, 1))
    const { planId } = await journey.call<{ planId: string }>(
      'cos.proposals.plan',
      { callerSessionId: `home-${SUPERAGENT}`, accept: [id] },
      { kind: 'local-cli' }
    )
    const make = vi.spyOn(journey.items, 'startFor').mockImplementation(() => {
      throw new Error('disk full')
    })
    await journey.call('bots.proposals.confirmPlan', { botId: SUPERAGENT, planId }, ...phone)
    // The item and the owner's words on it are one write, so neither is there.
    expect(itemsIn(journey, 'docs')).toEqual([])
    make.mockRestore()
    await journey.at(on(1, 8, 2))
    expect(itemSays()).toEqual([{ actor: { kind: 'owner', device: 'phone-1' }, text: 'Go ahead' }])
  })
})

describe('an answer given on the item itself', () => {
  const asked = async () => {
    journey = openJourney([bot('docs')])
    const id = proposesIn(journey, 'docs', 'Update the setup guide')
    await journey.at(on(1, 8, 1))
    return { id, uid: itemsIn(journey, 'docs')[0]!.uid }
  }
  const answersThere = async (uid: string, text: string) => {
    says(uid, text, false)
    journey.runtime.botItems.changed([journey.items.get(uid)!])
    await journey.settle()
  }

  it('is read however long the item is by then', async () => {
    const { id, uid } = await asked()
    for (let line = 0; line < 210; line += 1) {
      const actor = { kind: 'bot', botId: 'docs', chatId: 'home-docs' } as const
      journey.items.comment(uid, `Looked at page ${line}.`, actor)
    }
    await answersThere(uid, 'Go ahead')
    expect(journey.goals.proposal(id)!.state).toBe('accepted')
  })

  it('is about the item alone once the goal ended, which closes what it asked', async () => {
    const { id, uid } = await asked()
    const goal = journey.goals.goals('docs').find(({ title }) => title === 'docs watches')!
    await journey.call('bots.goals.archive', { botId: 'docs', goalId: goal.id })
    expect([journey.goals.proposal(id)!.state, statusOf(uid)]).toEqual(['withdrawn', 'canceled'])
    expect(journey.needsYou('docs')).toBe(0)
    await answersThere(uid, 'Go ahead')
    expect(journey.goals.proposal(id)!.state).toBe('withdrawn')
    expect(journey.goals.owedFeedback('docs')).toEqual([])
  })
})

it('asks for nothing twice when arranged and untouched', async () => {
  const { uid } = await askedBefore()
  journey.answerWith(arranges(() => ({ rank: ['R1'] })))
  await journey.at(on(1, 9))
  expect(statusOf(uid)).toBe('canceled')
  expect(journey.needsYou('docs')).toBe(0)
  expect(briefingsIn(journey)).toHaveLength(1)
})
