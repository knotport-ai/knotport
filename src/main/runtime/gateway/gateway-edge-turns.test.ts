// Which turns of a page are told from more than the page, what is read for them, and what that says.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { gatewayEdgeTurns, readGatewayPageTurns } from './gateway-edge-turns'
import { pageOf, turnEntriesOf } from './gateway-history-page.test-fixture'
import { gatewayPageCards } from './gateway-page-cards'
import {
  beside,
  edits,
  HOME,
  journal,
  mail,
  MAP,
  move,
  note,
  says,
  step,
  turn,
  type Entry
} from './gateway-presentation.test-fixture'

const host = vi.hoisted(() => ({
  turnEntries: vi.fn(),
  journalReads: vi.fn(async () => ({ turnEntries: host.turnEntries }))
}))
vi.mock('../../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: vi.fn(() => host)
}))

const quiet = says('quiet', 'assistant', 'NO_REPLY')
const report = mail('mail', 'Atlas', 'The pier is drawn')
const after = beside(note('after', [move(MAP, 'done')]))
const check = (...did: Entry[]) => turn('check', [report, ...did])
const last = turn('last', [
  mail('last-mail', 'Birch', 'The ferry is listed'),
  says('last-quiet', 'assistant', 'NO_REPLY')
])
const before = turn('before', [says('ask', 'user', 'Draw it.'), says('ok', 'assistant', 'Yes.')])

/** The entries of this chat from `from` on, as its newest page, or up to `to`, as one above that. */
function pageFrom(chat: readonly AgentJournalRenderItem[], from: string, to?: string) {
  const at = (id: string) => chat.findIndex(({ itemId }) => itemId === id)
  const shown = chat.slice(0, to === undefined ? undefined : at(to) + 1)
  return { ...pageOf([...shown], shown.length - at(from)), hasNewer: to !== undefined }
}

/** The newest page, of a chat whose latest turn is `check`. */
const withLatest = (chat: readonly AgentJournalRenderItem[], from: string) => {
  const record = chat.find(({ itemId }) => itemId === 'check')!
  const { observedAt, body } = record
  if (body.kind !== 'turn') {
    throw new Error('The check has a record.')
  }
  return { ...pageFrom(chat, from), latestTurn: { itemId: 'check', observedAt, turn: body } }
}

let chat: AgentJournalRenderItem[]
const silentTurns = async (page: Parameters<typeof readGatewayPageTurns>[1]) => {
  const turns = await readGatewayPageTurns(HOME, page, gatewayPageCards(page.items))
  return [...turns.silentTurns(() => new Map())]
}

beforeEach(() => {
  host.journalReads.mockClear()
  host.turnEntries.mockReset().mockImplementation(async (asked) => turnEntriesOf(chat, asked))
})

describe('the turns a page cannot tell', () => {
  const quietChat = journal(1, before, check(step('s1'), step('s2'), quiet), after)
  const edgesOf = (page: Parameters<typeof gatewayEdgeTurns>[0]) => [...gatewayEdgeTurns(page)]

  it.each([
    ['its record', 'check'],
    ['a record with nothing after it', 'check', 'check']
  ])('are the one whose opener is above, from %s', (_what, from, to?: string) => {
    expect(edgesOf(pageFrom(quietChat, from, to))).toEqual(['check'])
  })

  it('are the latest one where even its record is above', () => {
    for (const from of ['s1', 's2', 'quiet']) {
      expect(edgesOf(withLatest(quietChat, from))).toEqual(['check'])
      // Of any other the page shows no work, so there is nothing to tell.
      expect(edgesOf(pageFrom(quietChat, from))).toEqual([])
    }
  })

  it('are the last one of a page that has newer entries', () => {
    for (const to of ['check', 's1', 's2', 'quiet', 'after']) {
      expect(edgesOf(pageFrom(quietChat, 'mail', to))).toEqual(['check'])
    }
  })

  it('are not one the page holds whole', () => {
    expect(edgesOf(pageFrom(quietChat, 'ok'))).toEqual([])
    expect(edgesOf(pageFrom(quietChat, 'mail'))).toEqual([])
  })

  it.each<[string, AgentJournalRenderItem[]]>([
    ['said something', check(says('r', 'assistant', 'It is done.'), quiet)],
    ['changed a file', check(edits('e1'), quiet)],
    ['had a step fail', check(step('s1', { state: 'failed' }), quiet)],
    ['was told something by the owner', check(says('u', 'user', 'Hurry.'), quiet)],
    ['failed', turn('check', [report, quiet], { outcome: 'failure' })],
    [
      'was stopped',
      turn('check', [report, quiet], { state: 'interrupted', outcome: 'cancellation' })
    ],
    ['failed before it wrote anything', turn('check', [null], { outcome: 'failure' })],
    ['still runs', turn('check', [report, step('s1')], { state: 'running' })]
  ])('are not one that %s where the page shows it', (_what, entries) => {
    expect(edgesOf(pageFrom(journal(1, before, entries, after), 'check'))).toEqual([])
  })

  it('are not one whose record names no opener', () => {
    const unnamed = turn('check', [report, quiet], { userItemId: undefined })
    expect(edgesOf(pageFrom(journal(1, before, unnamed, after), 'check'))).toEqual([])
  })

  it('are one that nobody opened, whatever row its steps join', async () => {
    // The step joins the row of the turn before, so the page shows nothing of this turn's own.
    chat = journal(1, last, turn('check', [null, step('s1')]), after)
    expect(edgesOf(pageFrom(chat, 'last-mail'))).toContain('check')
    expect(await silentTurns(pageFrom(chat, 'last-mail'))).toEqual(['last', 'check'])
  })
})

describe('a turn told apart from the turns around it', () => {
  it.each<[string, Entry]>([
    ['of a step that joined the row of the turn before', edits('e1')],
    ['of an agent it started', { ...edits('e1'), agentId: 'helper' }]
  ])('keeps its work for a file, though that is %s', async (_what, edit) => {
    chat = journal(1, before, last, turn('check', [null, edit]), after)
    const page = pageFrom(chat, 'last-mail')
    expect([...gatewayEdgeTurns(page)]).not.toContain('check')
    expect(await silentTurns(page)).not.toContain('check')
  })

  it("is the owner's though their message is above the page, and another turn between", async () => {
    const waited = says('waited', 'user', 'And the quay.')
    const late = turn('check', [null, step('s1'), quiet], { userItemId: 'waited' })
    chat = journal(1, beside(waited), before, last, late, after)
    expect(await silentTurns(pageFrom(chat, 'waited'))).toEqual(['last'])
    expect(await silentTurns(pageFrom(chat, 'last-mail'))).toEqual(['last'])
  })
})

describe('the rest of a turn', () => {
  it('is read once for a page, by the turns it is of, and only when it is needed', async () => {
    chat = journal(1, before, check(step('s1'), quiet), after, last)
    expect(await silentTurns(pageFrom(chat, 'check', 'last'))).toEqual(['check', 'last'])
    expect(host.turnEntries.mock.calls).toEqual([[['check', 'last']]])
    host.journalReads.mockClear()
    expect(await silentTurns(pageFrom(chat, 'ask'))).toEqual(['check', 'last'])
    expect(host.journalReads).not.toHaveBeenCalled()
  })

  const steps = [step('s1'), step('s2'), quiet]
  it.each<[string, AgentJournalRenderItem[], boolean]>([
    ['another chat opened it', check(...steps), true],
    ['the owner opened it', turn('check', [says('mail', 'user', 'Look.'), ...steps]), false],
    ['it changed a file', check(edits('e1'), ...steps), false],
    ['it said something', check(says('r', 'assistant', 'Looking.'), ...steps), false],
    ['a step failed', check(step('f', { state: 'failed' }), ...steps), false],
    [
      'a step was cut to fit',
      check(
        step('big', {
          output: { head: 'x'.repeat(20_000), byteLength: 20_000, digest: 'd', truncated: false }
        }),
        ...steps
      ),
      false
    ]
  ])('tells above the page that %s', async (_what, entries, silent) => {
    chat = journal(1, before, entries, after)
    const page = withLatest(chat, 's2')
    expect([...gatewayEdgeTurns(page)]).toEqual(['check'])
    expect(await silentTurns(page)).toEqual(silent ? ['check'] : [])
  })

  it('counts below a page above the newest one, not below the newest as it was read', async () => {
    chat = journal(1, before, check(step('s1'), says('late', 'assistant', 'Found it.')))
    expect(await silentTurns(pageFrom(chat, 'mail', 's1'))).toEqual([])
    const asRead = { ...withLatest(chat.slice(0, -1), 's1'), hasOlder: true }
    expect(await silentTurns(asRead)).toEqual(['check'])
  })

  it('leaves its work where there is more of it than can be read, and the others are told', async () => {
    chat = journal(1, before, check(quiet), after, last)
    const page = pageFrom(chat, 'check', 'last')
    host.turnEntries.mockResolvedValue({ ...turnEntriesOf(chat, ['last']), unread: ['check'] })
    expect(await silentTurns(page)).toEqual(['last'])
  })

  it('leaves its work where no host has the chat', async () => {
    chat = journal(1, before, check(quiet), after, last)
    vi.mocked(getStructuredAgentSessionHost).mockReturnValueOnce(null)
    expect(await silentTurns(pageFrom(chat, 'check'))).toEqual(['last'])
  })

  it('leaves the page to tell what it can when it cannot be read', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    chat = journal(1, before, check(quiet), after, last)
    host.turnEntries.mockRejectedValue(new Error('The journal is closed.'))
    expect(await silentTurns(pageFrom(chat, 'check'))).toEqual(['last'])
    expect(warned.mock.calls).toEqual([
      ["[gateway] The rest of a chat's turn could not be read for a phone."]
    ])
    warned.mockRestore()
  })
})
