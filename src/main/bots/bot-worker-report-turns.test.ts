// Which turn took a report's mail, and from when on it could have told of it.
import { expect, it } from 'vitest'
import { agentJournalSubmissionKey } from '../../shared/agent-session/journal/agent-session-journal-item-key'
import type {
  AgentJournalItemBody,
  AgentJournalRenderItem,
  AgentJournalSubmission,
  AgentJournalTurnItem
} from '../../shared/agent-session/journal/agent-session-journal-types'
import { reportFate, reportTurns, type ReportMail } from './bot-worker-report-turns'

type Row = [itemId: string, at: number, body: AgentJournalItemBody, turn?: string]

const says = (text: string, role: 'assistant' | 'user' = 'assistant'): AgentJournalItemBody => ({
  kind: 'message',
  role,
  blocks: [{ type: 'text', text }]
})
const mail = (messageId: string): AgentJournalItemBody => ({
  kind: 'message',
  role: 'user',
  blocks: [{ type: 'text', text: 'New mail.' }],
  from: {
    kind: 'agent',
    senders: [],
    orchestration: {
      message: 'mail-notice',
      mailbox: 'run:1',
      dispatchId: null,
      messages: [{ messageId, runId: '1', from: 'worker' }]
    }
  }
})
const turn = (over: Partial<AgentJournalTurnItem>): AgentJournalItemBody => ({
  kind: 'turn',
  turnId: 't1',
  state: 'completed',
  outcome: 'success',
  startedAt: 10,
  completedAt: 100,
  ...over
})
const sent = (over: Partial<AgentJournalSubmission>): AgentJournalSubmission => ({
  clientMessageId: 'mail-1',
  fence: 1,
  payloadFingerprint: '',
  dispatchState: 'accepted',
  providerItemId: null,
  reason: null,
  submittedAt: 20,
  resolvedAt: 30,
  ...over
})
const MAIL_ROW = agentJournalSubmissionKey('mail-1')

function fate(
  rows: readonly Row[],
  submissions: readonly AgentJournalSubmission[] = [],
  of: ReportMail = { id: 'report', readAt: 30 }
) {
  const items = rows.map(
    ([itemId, observedAt, body, turnItemId], sequence): AgentJournalRenderItem => ({
      itemId,
      revision: 1,
      sequence,
      observedAt,
      body,
      turnScope: turnItemId ? { kind: 'turn', turnItemId } : { kind: 'thread' }
    })
  )
  const journal = { items, submissions }
  return reportFate(journal, reportTurns(journal), of)
}

const OWNER_TURN: Row[] = [
  ['ask', 10, says('How is it going?', 'user')],
  ['turn-1', 11, turn({ userItemId: 'ask' })]
]

it('counts words from when the agent took mail sent into its turn, not from when it was sent', () => {
  const rows = (repliedAt: number): Row[] => [
    ...OWNER_TURN,
    [MAIL_ROW, 20, mail('report'), 'turn-1'],
    ['reply', repliedAt, says('Still looking.'), 'turn-1']
  ]
  expect(fate(rows(25), [sent({})]).kind).toBe('silent')
  expect(fate(rows(35), [sent({})]).kind).toBe('replied')
  // Never taken: whatever the turn said, it did not have it.
  const unread = { id: 'report', readAt: null }
  const pending = sent({ dispatchState: 'pending', resolvedAt: null })
  expect(fate(rows(35), [pending], unread).kind).toBe('silent')
})

it.each([
  ['nothing is known of how it was sent', []],
  ['nobody knows whether the agent got it', [sent({ dispatchState: 'unknown', resolvedAt: 21 })]],
  ['it was refused', [sent({ dispatchState: 'rejected', resolvedAt: 21 })]]
])('counts words from when the agent read mail sent into its turn when %s', (_, submissions) => {
  // Sent at 20, a word of progress at 25, read at 30.
  const progress: Row[] = [
    ...OWNER_TURN,
    [MAIL_ROW, 20, mail('report'), 'turn-1'],
    ['progress', 25, says('Still looking.'), 'turn-1']
  ]
  expect(fate(progress, submissions)).toMatchObject({ kind: 'silent', replies: [] })
  const reply: Row = ['reply', 35, says('It is done.'), 'turn-1']
  expect(fate([...progress, reply], submissions)).toMatchObject({
    kind: 'replied',
    replies: [{ text: 'It is done.' }]
  })
  // Without a time it was read, no word is known to come after.
  const unread = { id: 'report', readAt: null }
  expect(fate([...progress, reply], submissions, unread)).toMatchObject({ replies: [] })
  // Nor in the turn that carried on from it.
  const next: Row[] = [
    ['turn-2', 110, turn({ turnId: 't2', startedAt: 110, completedAt: 130 })],
    ['more', 120, says('All wrapped up.'), 'turn-2']
  ]
  expect(fate([...progress, ...next], submissions, unread)).toMatchObject({ replies: [] })
  expect(fate([...progress, ...next], submissions).replies).toMatchObject([
    { text: 'All wrapped up.' }
  ])
})

it('takes only what the turn said after its last tool call for a reply', () => {
  const ran: AgentJournalItemBody = {
    kind: 'tool-call',
    name: 'Bash',
    input: { command: 'git log' },
    state: 'completed'
  }
  const edit: AgentJournalItemBody = {
    kind: 'diff',
    path: 'a.ts',
    patch: { head: '', byteLength: 0, truncated: false, digest: '' }
  }
  const progress: Row = ['progress', 35, says('Checking both.'), 'turn-1']
  for (const body of [ran, edit]) {
    // By the turn it names, or, in an older chat, by where it stands.
    for (const scope of ['turn-1', undefined]) {
      const rows: Row[] = [...OWNER_TURN, progress, ['work', 36, body, scope]]
      expect(fate(rows)).toMatchObject({ kind: 'silent', replies: [] })
      expect(fate([...rows, ['reply', 37, says('It is done.'), 'turn-1']]).replies).toMatchObject([
        { text: 'It is done.' }
      ])
    }
  }
})

it('goes by when the agent read mail itself, in the turn that ran then', () => {
  const rows: Row[] = [
    ...OWNER_TURN,
    ['before', 20, says('Looking.'), 'turn-1'],
    ['after', 40, says('It is done.'), 'turn-1']
  ]
  expect(fate(rows)).toMatchObject({ kind: 'replied', replies: [{ text: 'It is done.' }] })
  expect(fate(rows.slice(0, 3)).kind).toBe('silent')
  expect(fate(rows, [], { id: 'report', readAt: null }).kind).toBe('unread')
  // Read when no turn of this chat ran: none of them can tell of it.
  expect(fate(rows, [], { id: 'report', readAt: 500 })).toMatchObject({ kind: 'silent', turns: [] })
})

it('finds the turn a crash cut off, which never says when it ended', () => {
  const rows: Row[] = [
    ['ask', 10, says('How is it going?', 'user')],
    [
      'turn-1',
      11,
      turn({ userItemId: 'ask', state: 'interrupted', outcome: undefined, completedAt: undefined })
    ]
  ]
  expect(fate(rows).turns).toHaveLength(1)
})

it('is on its way while the agent is being handed it', () => {
  const rows: Row[] = [...OWNER_TURN, [MAIL_ROW, 20, mail('report')]]
  const unread = { id: 'report', readAt: null }
  expect(fate(rows, [sent({ dispatchState: 'pending', resolvedAt: null })], unread).kind).toBe(
    'running'
  )
  expect(fate(rows, [sent({ dispatchState: 'rejected' })], unread).kind).toBe('unread')
})

it("never takes a helper's words for the bot's", () => {
  const rows: Row[] = [
    ['mail', 9, mail('report')],
    ['turn-1', 11, turn({ userItemId: 'mail' })]
  ]
  const items = rows.map(([itemId, observedAt, body], sequence): AgentJournalRenderItem => ({
    itemId,
    revision: 1,
    sequence,
    observedAt,
    body
  }))
  const helper: AgentJournalRenderItem = {
    itemId: 'helper',
    revision: 1,
    sequence: 2,
    observedAt: 40,
    agentId: 'helper-1',
    body: says('The paper is fine.')
  }
  const journal = { items: [...items, helper], submissions: [] }
  expect(reportFate(journal, reportTurns(journal), { id: 'report', readAt: 30 }).kind).toBe(
    'silent'
  )
})
