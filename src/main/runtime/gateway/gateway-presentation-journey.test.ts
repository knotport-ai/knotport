// The Superagent's chat on its owner's phone, drawn as the desktop draws it: written by the real host,
// read page by page through the real gateway.

// First: it stands in for the host's edges before anything here loads them.
import { HOME, openPhoneJourney, type PhoneJourney } from './gateway-goal-journey.test-fixture'
import { afterEach, expect, it, vi } from 'vitest'
import type { AgentJournalItemBody } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { goalRollupBody } from '../../../shared/bots/bot-goal-rollup-cards'
import { SUPERAGENT, superagent } from '../../bots/goals/goal-rollup-journey.test-fixture'
import { rollupCard } from './gateway-goal-cards.test-fixture'
import {
  edits,
  mail,
  MAP,
  move,
  note,
  says,
  step,
  TIMES,
  type Entry
} from './gateway-presentation.test-fixture'
import {
  clearRigChat,
  rewindRigChat,
  writeRigTurn
} from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-rewind-rig.test-fixture'
import { drawnRows, presentationFaults } from './gateway-presentation-reading.test-fixture'

let phone: PhoneJourney
afterEach(async () => {
  vi.restoreAllMocks()
  await phone.close()
})

const idOf = new Map<string, string>()
/** Mail of another chat's, which is no worker of this one. */
const hears = (id: string, name: string, text: string) => mail(id, name, text, { relation: 'none' })

/** A turn as the host writes it: what opened it, its record, and what it did. */
async function takesTurn(id: string, opener: Entry, ...rest: Entry[]): Promise<void> {
  const journal = phone.journal(HOME)
  const thread = { fence: 1, turnScope: AGENT_JOURNAL_THREAD_SCOPE }
  const ask = await journal.appendItem(
    { provider: 'knotport', clientMessageId: opener.id },
    opener.body,
    thread
  )
  idOf.set(ask.itemId, opener.id)
  const codex = { provider: 'codex', threadId: 'thread-1', turnId: id } as const
  const record: AgentJournalItemBody = {
    kind: 'turn',
    turnId: id,
    state: 'completed',
    outcome: 'success',
    userItemId: ask.itemId,
    startedAt: 1_000,
    completedAt: 5_000
  }
  const turn = await journal.appendItem({ ...codex, ordinal: 0 }, record, thread)
  idOf.set(turn.itemId, id)
  for (const [index, entry] of rest.entries()) {
    const written = await journal.appendItem({ ...codex, ordinal: index + 1 }, entry.body, {
      fence: 1,
      turnScope: { kind: 'turn', turnItemId: turn.itemId }
    })
    idOf.set(written.itemId, entry.id)
  }
}
const writesNote = async (entry: Entry): Promise<void> => {
  const written = await phone
    .journal(HOME)
    .appendItem({ provider: 'knotport', clientMessageId: entry.id }, entry.body, {
      fence: 1,
      turnScope: AGENT_JOURNAL_THREAD_SCOPE
    })
  idOf.set(written.itemId, entry.id)
}

/** What a phone asks for the page above with. */
const aboveOf = ({ oldestHistoryCursor: cursor }: Awaited<ReturnType<PhoneJourney['thread']>>) => {
  if (!cursor || !('revision' in cursor)) {
    throw new Error('A page of a phone that asks for the presentation says where it goes on.')
  }
  return cursor
}
const named = (id: string): string => idOf.get(id.replace(/:item-.*$/, '')) ?? id
const drawn = (thread: Awaited<ReturnType<PhoneJourney['thread']>>) =>
  drawnRows(thread.presentation!).map((row) =>
    'row' in row ? named(row.row) : row.fold.map(named)
  )

async function openChat(): Promise<void> {
  phone = await openPhoneJourney([superagent()])
  const quiet = says('quiet', 'assistant', 'NO_REPLY')
  await takesTurn(
    't-ask',
    says('ask', 'user', 'Get both ready.'),
    says('ok', 'assistant', 'On it.')
  )
  await takesTurn('t-1', hears('mail-1', 'Atlas', 'Piers are drawn'), step('s-1'), quiet)
  await takesTurn('t-2', hears('mail-2', 'Birch', 'Ferries are listed'), step('s-2'), quiet)
  await writesNote(note('note-1', [move(MAP, 'done')]))
  await phone.writes(HOME, goalRollupBody(rollupCard({ botId: SUPERAGENT })), 'goal-rollup:r1')
  await takesTurn('t-3', hears('mail-3', 'Atlas', 'One more fix'), edits('edit-3'))
  await takesTurn('t-4', hears('mail-4', 'Birch', 'All done'), step('s-4'), quiet)
  await writesNote(note('note-2', [move(TIMES, 'done')]))
}

it('reads in the order it came, with its goal card in place', async () => {
  await openChat()
  const thread = await phone.thread({ presentationVersion: 1, goalCardsVersion: 1 })
  expect(presentationFaults(thread.messages, thread.presentation)).toEqual([])
  const card = thread.messages.find(({ kind }) => kind === 'goal_rollup')!
  expect(drawn(thread)).toEqual([
    'ask',
    't-ask',
    'ok',
    ['mail-1', 'mail-2', 'note-1'],
    card.id,
    'mail-3',
    't-3',
    ['mail-4', 'note-2']
  ])
  // One that never asked for goal cards gets no trace of them here either.
  const without = await phone.thread({ presentationVersion: 1 })
  expect(JSON.stringify(without)).not.toMatch(/goal_|goal-rollup/)
  expect(presentationFaults(without.messages, without.presentation)).toEqual([])
  // One that asked for neither gets what it always did.
  const { presentation: _presentation, ...rest } = without
  const plain = await phone.thread({})
  expect(rest).toEqual({
    ...plain,
    oldestHistoryCursor: { ...plain.oldestHistoryCursor, revision: 0 }
  })
})

it("reads to the top page by page, as the host's own cursors say", async () => {
  await openChat()
  const asked = { presentationVersion: 1, goalCardsVersion: 1, limit: 6 } as const
  const newest = await phone.thread(asked)
  const pages = [newest]
  while (pages[0]!.hasOlderHistory) {
    const before = aboveOf(pages[0]!)
    const above = await phone.thread({ ...asked, before })
    expect(above).toMatchObject({ before, activityVersion: 1 })
    expect(presentationFaults(above.messages, above.presentation)).toEqual([])
    pages.unshift(above)
  }
  expect(pages.length).toBeGreaterThan(3)
  const seen = pages.flatMap(({ presentation }) =>
    presentation!.rows.flatMap(({ sourceIds }) => sourceIds.map(named))
  )
  expect(new Set(seen).size).toBe(seen.length)
  // Work a page can't see the whole of shows; nothing that stays in sight on one page is lost here.
  for (const id of [
    'ask',
    'ok',
    'mail-1',
    'mail-2',
    'note-1',
    'mail-3',
    't-3',
    'mail-4',
    'note-2'
  ]) {
    expect(seen).toContain(id)
  }
  const stale = { ...aboveOf(newest), epoch: 'another-epoch' }
  await expect(phone.thread({ ...asked, before: stale })).rejects.toMatchObject({
    code: 'gateway_cursor_expired'
  })
})

it('reads on after new messages, but not once some of the chat was taken back', async () => {
  phone = await openPhoneJourney([superagent()])
  const { chat } = phone
  const reply = says('r', 'assistant', 'Done.').body
  await writeRigTurn(chat, HOME, 'one', [reply])
  await clearRigChat(chat, HOME)
  await writeRigTurn(chat, HOME, 'two', [reply, reply])
  const [three] = await writeRigTurn(chat, HOME, 'three', [reply, reply])
  const asked = { presentationVersion: 1, limit: 2 } as const
  const before = aboveOf(await phone.thread(asked))
  const [four] = await writeRigTurn(chat, HOME, 'four', [reply])
  const above = await phone.thread({ ...asked, before })
  expect(above.messages.length).toBeGreaterThan(0)
  await rewindRigChat(chat, HOME, four!)
  await rewindRigChat(chat, HOME, three!)
  // The chat keeps its epoch and has grown past the cursor, so only the revision tells.
  const now = aboveOf(await phone.thread(asked))
  expect(now.epoch).toBe(before.epoch)
  expect(now.revision).toBeGreaterThan(before.revision)
  await expect(phone.thread({ ...asked, before })).rejects.toMatchObject({
    code: 'gateway_cursor_expired'
  })
  expect(await phone.thread({ ...asked, before: now })).toMatchObject({ before: now })
})

it('is not read by a phone whose grant was taken back', async () => {
  await openChat()
  const before = aboveOf(await phone.thread({ presentationVersion: 1, limit: 6 }))
  await phone.revoke()
  await expect(phone.thread({ presentationVersion: 1 })).rejects.toMatchObject({
    code: 'gateway_forbidden'
  })
  await expect(phone.thread({ presentationVersion: 1, before })).rejects.toMatchObject({
    code: 'gateway_forbidden'
  })
})
