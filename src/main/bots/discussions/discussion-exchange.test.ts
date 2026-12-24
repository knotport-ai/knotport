import { describe, expect, it } from 'vitest'
import { BOT_AGENTS } from '../../../shared/bot-types'
import type { DiscussionQuestionSnapshot } from '../../../shared/conversations/discussion-records'
import { DISCUSSION_FINAL_DRAFT_MAX_BYTES } from '../../../shared/conversations/discussion-records'
import {
  CONSENT,
  makeDiscussionRun,
  PEER_BOT,
  reply as revisionOneReply,
  SELF_BOT
} from './discussion-turn.test-fixture'

const turn = (text: string, rest = '') => `<discussion_reply>${text}</discussion_reply>${rest}`
const draft = (text: string, keys = '') =>
  `<discussion_final_draft key_actions="${keys}">${text}</discussion_final_draft>`
const question = (
  id: string,
  overrides: Partial<DiscussionQuestionSnapshot> = {}
): DiscussionQuestionSnapshot => ({
  id,
  question: `Question ${id}?`,
  asked_by_bot_id: PEER_BOT,
  addressed_to: 'bot',
  status: 'open',
  asked_in_turn: 2,
  ...overrides
})

function exchange(options: Partial<Parameters<typeof makeDiscussionRun>[0]>) {
  return makeDiscussionRun({
    responses: [],
    ...options,
    discussion: { revision: 2, round_index: 2, round_budget: 3, ...options.discussion }
  })
}

describe('the agent behind a revision 2 turn', () => {
  it.each(BOT_AGENTS)('writes on %s with its own tools', async (agent) => {
    const run = exchange({ responses: [turn('CSV works.')], agent, ledger: [CONSENT] })
    await run.start()
    expect(run.sent().map(({ body }) => body)).toEqual(['CSV works.'])
    expect(run.turns[0]!.bot.agent).toBe(agent)
    expect(run.turns[0]!.policy).toMatchObject({
      isOwnerRequest: false,
      allowShellExec: true,
      allowMcpServers: true,
      allowPublicWeb: true,
      disallowedTools: []
    })
    expect(run.turns[0]!.prompt).toContain('use your own judgment about which steps and tools')
    expect(run.turns[0]!.prompt).toContain('leave out anything private you looked up yourself')
    expect(run.turns[0]!.prompt).not.toContain('tools are off')
  })
})

describe('who is asked before a revision 2 discussion', () => {
  it('lets the initiator’s bot open it without a word to its owner', async () => {
    const run = exchange({
      responses: [turn('I propose May.')],
      ledger: [],
      role: 'initiator',
      turnIndex: 1,
      discussion: { opening: true, initiator_consented: true, brief: 'Agree on a launch month' }
    })
    await run.start()
    expect(run.registry.list()).toEqual([])
    expect(run.sent().map(({ body }) => body)).toEqual(['I propose May.'])
    expect(run.port.signoffTier).not.toHaveBeenCalled()
    expect(run.turns[0]!.prompt).toContain('You open this discussion')
    expect(run.turns[0]!.prompt).toContain('Agree on a launch month')
  })

  it('asks the invitee’s owner who asks every time, by the discussion’s own name', async () => {
    const run = exchange({ responses: [turn('Hello.')], ledger: [], turnIndex: 2 })
    const done = run.start()
    const pending = await run.pending()
    expect(pending).toMatchObject({
      title: "Discussion from Ann's Peer Bot: Export format",
      discussion: { topic: 'Export format', role: 'invitee' }
    })
    expect(JSON.stringify(pending)).not.toContain('Handoff')
    expect(run.turns).toEqual([])
    run.answerOnCard({ decision: 'approve' })
    await done
    expect(run.sent()).toHaveLength(1)
  })

  it('declines when that owner does', async () => {
    const run = exchange({ ledger: [], turnIndex: 2 })
    const done = run.start()
    await run.pending()
    run.answerOnCard({ decision: 'deny' })
    await done
    expect(run.sent()).toEqual([])
    expect(run.delegations.decline).toHaveBeenCalledTimes(1)
  })

  it.each(['ask_on_key_actions', 'full_access'] as const)(
    'does not ask an invitee’s owner who chose %s',
    async (tier) => {
      const run = exchange({
        responses: [turn('Hello.')],
        ledger: [],
        turnIndex: 2,
        signoffTier: async () => tier
      })
      await run.start()
      expect(run.registry.list()).toEqual([])
      expect(run.sent()).toHaveLength(1)
    }
  )

  it('asks when the tier can not be read', async () => {
    const run = exchange({
      ledger: [],
      turnIndex: 2,
      signoffTier: async () => {
        throw new Error('offline')
      }
    })
    const done = run.start()
    expect(await run.pending()).toBeTruthy()
    run.answerOnCard({ decision: 'deny' })
    await done
  })
})

describe('a turn of a revision 2 discussion', () => {
  it('sends the exact draft with its key actions, and concludes nothing itself', async () => {
    const text = '1. Launch in May.\n\n2. Ann   pays $4,000 by June 3.'
    const run = exchange({
      responses: [turn('Agreed.', `<discussion_summary>Agrees</discussion_summary>${draft(text)}`)]
    })
    await run.start()
    expect(run.sent()[0]).toMatchObject({
      body: 'Agreed.',
      metadata: {
        discussion_summary: 'Agrees',
        discussion_final: true,
        discussion_final_draft: text,
        // The bot marked none; the host reads the price and the date in the draft itself.
        discussion_has_key_actions: true,
        discussion_key_actions: ['money', 'schedule']
      }
    })
    expect(run.port.conclude).not.toHaveBeenCalled()
    expect(run.delegations.complete).not.toHaveBeenCalled()
    expect(run.registry.list()).toEqual([])
  })

  it('marks no key action where a draft commits nobody', async () => {
    const run = exchange({ responses: [turn('Agreed.', draft('We both use CSV.'))] })
    await run.start()
    expect(run.sent()[0]!.metadata).toMatchObject({ discussion_final: true })
    expect(run.sent()[0]!.metadata).not.toHaveProperty('discussion_has_key_actions')
  })

  it('sends only the question operations that can apply', async () => {
    const run = exchange({
      responses: [
        turn(
          'Forty.',
          [
            '<discussion_answer id="q1">Forty seats.</discussion_answer>',
            '<discussion_escalate id="q2"></discussion_escalate>',
            '<discussion_answer id="q3">Its own question</discussion_answer>',
            '<discussion_answer id="q4">Already answered</discussion_answer>',
            '<discussion_answer id="q9">No such question</discussion_answer>',
            '<discussion_question to="owner">Is May fine?</discussion_question>'
          ].join('')
        )
      ],
      discussion: {
        questions: [
          question('q1'),
          question('q2'),
          question('q3', { asked_by_bot_id: SELF_BOT }),
          question('q4', { status: 'answered', answer: 'Yes' })
        ]
      }
    })
    await run.start()
    expect(run.turns[0]!.prompt).toContain('q1 (asked by the other bot, open, waits for you)')
    expect(run.sent()[0]!.metadata).toMatchObject({
      discussion_questions: {
        ask: [{ question: 'Is May fine?', to: 'owner' }],
        answer: [{ id: 'q1', answer: 'Forty seats.' }],
        escalate: ['q2']
      }
    })
  })

  it('holds a draft while a question is open, and lets the bot answer it first', async () => {
    const run = exchange({
      responses: [
        turn('Agreed.', draft('Use CSV.')),
        turn('Agreed.', `<discussion_answer id="q1">Yes.</discussion_answer>${draft('Use CSV.')}`)
      ],
      discussion: { questions: [question('q1')] }
    })
    await run.start()
    expect(run.turns[1]!.prompt).toContain('q1 is still open')
    expect(run.sent()).toHaveLength(1)
    expect(run.sent()[0]!.metadata).toMatchObject({ discussion_final_draft: 'Use CSV.' })
  })

  it('leaves the draft out when the bot insists, or asks something in the same turn', async () => {
    const insists = exchange({
      responses: [turn('Agreed.', draft('Use CSV.')), turn('Agreed.', draft('Use CSV.'))],
      discussion: { questions: [question('q1', { addressed_to: 'owner' })] }
    })
    await insists.start()
    expect(insists.sent()[0]!.metadata).not.toHaveProperty('discussion_final')

    const asks = exchange({
      responses: [
        turn('Agreed?', `<discussion_question>CSV?</discussion_question>${draft('Use CSV.')}`)
      ]
    })
    await asks.start()
    expect(asks.sent()[0]!.metadata).not.toHaveProperty('discussion_final_draft')
  })

  it('has no draft in the opening turn', async () => {
    const run = exchange({
      responses: [turn('Use CSV.', draft('Use CSV.'))],
      role: 'initiator',
      turnIndex: 1
    })
    await run.start()
    expect(run.sent()[0]!.metadata).not.toHaveProperty('discussion_final')
  })

  it('never cuts a draft that is too long: it is written again', async () => {
    const run = exchange({
      responses: [
        turn('Agreed.', draft('x'.repeat(DISCUSSION_FINAL_DRAFT_MAX_BYTES + 1))),
        turn('Agreed.', draft('Short.'))
      ]
    })
    await run.start()
    expect(run.turns[1]!.prompt).toContain('too long to sign')
    expect(run.sent()[0]!.metadata).toMatchObject({ discussion_final_draft: 'Short.' })
  })

  it.each([
    ['the turn', turn('It is in /Users/olive/export.csv')],
    ['the draft', turn('Agreed.', draft('Read /Users/olive/export.csv'))],
    [
      'a question',
      turn('Hm.', '<discussion_question>Is /Users/olive/a.csv it?</discussion_question>')
    ]
  ])('never sends a private path in %s, at any tier', async (_name, response) => {
    const run = exchange({
      responses: [response, turn('It is ready.')],
      signoffTier: async () => 'full_access'
    })
    await run.start()
    expect(run.turns[1]!.prompt).toContain('must not leave this computer')
    expect(run.sent().map(({ body }) => body)).toEqual(['It is ready.'])
    expect(JSON.stringify(run.sent())).not.toContain('/Users/olive')
  })

  it('sends nothing when the bot never writes a turn that can be read', async () => {
    const run = exchange({ responses: Array.from({ length: 6 }, () => revisionOneReply('Hi')) })
    await run.start()
    expect(run.sent()).toEqual([])
    expect(run.api.completeAgentRun).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ outcome: 'quiet' })
    )
  })

  it('shows an earlier draft whole, and keeps the owner’s guidance out of the shared text', async () => {
    const run = exchange({
      responses: [turn('Changed.')],
      ledger: [{ ...CONSENT, kind: 'consent', guidance: 'Never go below 50' }],
      discussion: {
        final_draft: { version: 1, text: 'Launch in May.', sha256: 'abc', status: 'superseded' }
      }
    })
    await run.start()
    expect(run.turns[0]!.prompt).toContain('An earlier final draft')
    expect(run.turns[0]!.prompt).toContain('Launch in May.')
    expect(run.turns[0]!.prompt).toContain('Never go below 50')
    expect(JSON.stringify(run.sent())).not.toContain('below 50')
  })
})
