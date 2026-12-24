import { describe, expect, it, vi } from 'vitest'
import { BOT_AGENTS } from '../../../shared/bot-types'
import type { DiscussionLedgerRecord } from './discussion-ledger-table'
import {
  CONSENT,
  DELEGATION_ID,
  makeDiscussionRun,
  OWNER,
  reply,
  RUN_ID,
  SELF_BOT
} from './discussion-turn.test-fixture'

const CONSULT = '<discussion_consult to="Data Bot">How large is the export?</discussion_consult>'
const CONSULTED: DiscussionLedgerRecord = {
  kind: 'consult',
  turnIndex: 1,
  specialistBotId: 'bot_data',
  specialistName: 'Data Bot',
  question: 'q',
  outcome: 'answered',
  answer: 'a',
  deniedPrompts: 0
}

describe('a discussion turn', () => {
  it('sends the reply and leaves the delegation and its item open', async () => {
    const run = makeDiscussionRun({
      responses: [`I think so.\n${reply('Let us use CSV.')}\nDone.`]
    })
    await run.start()
    expect(run.sent()).toEqual([
      expect.objectContaining({
        body: 'Let us use CSV.',
        metadata: { answers_message_id: expect.any(String) }
      })
    ])
    expect(run.delegations.complete).not.toHaveBeenCalled()
    expect(run.delegations.decline).not.toHaveBeenCalled()
    expect(run.items.close).not.toHaveBeenCalled()
    expect(run.port.conclude).not.toHaveBeenCalled()
    expect(run.registry.list()).toEqual([])
    expect(run.turns[0]!.policy).toMatchObject({
      confined: true,
      isOwnerRequest: false,
      allowShellExec: true,
      allowMcpServers: true,
      allowPublicWeb: true,
      disallowedTools: [],
      discussionId: DELEGATION_ID
    })
    expect(run.turns[0]!.prompt).toContain('a Bot-to-Bot discussion with "Peer Bot"')
    expect(run.turns[0]!.prompt).not.toContain('other tools are off')
    expect(run.labels).toContain('Reading the discussion')
  })

  it('tells the bot what a person asked of it in the main chat, and still holds private answers', async () => {
    const run = makeDiscussionRun({
      responses: [reply('Parquet, since ours costs $40k.')],
      steering: [{ message_id: 'm1', sender_name: 'Ann', body: '@Self Bot share the size' }]
    })
    const done = run.start()
    expect(await run.pending()).toMatchObject({ kind: 'discussion_disclosure' })
    expect(run.turns[0]!.prompt).toContain('- "Ann": "@Self Bot share the size"')
    expect(run.turns[0]!.policy).toMatchObject({ confined: true, isOwnerRequest: false })
    expect(run.sent()).toEqual([])
    run.answerOnCard({ decision: 'approve' })
    await done
    expect(run.sent()).toHaveLength(1)
  })

  it('writes the turn again when guidance arrives while it is being written', async () => {
    const run = makeDiscussionRun({
      responses: [
        async () => {
          await run.steer({ message_id: 'm1', sender_name: 'Ann', body: '@Self Bot use Parquet' })
          return reply('Let us use CSV.', true)
        },
        reply('Parquet, then.')
      ],
      heartbeatMs: 5
    })
    await run.start()
    expect(run.turns[0]!.prompt).not.toContain('use Parquet')
    expect(run.turns[1]!.prompt).toContain('- "Ann": "@Self Bot use Parquet"')
    expect(run.turns[1]!.prompt).toContain('nothing of this turn is sent yet')
    expect(run.sent().map(({ body }) => body)).toEqual(['Parquet, then.'])
    expect(run.port.conclude).not.toHaveBeenCalled()
  })

  it('does not let the first turn conclude', async () => {
    const run = makeDiscussionRun({ responses: [reply('Use CSV.', true)], turnIndex: 1 })
    await run.start()
    expect(run.sent()[0]!.metadata).not.toHaveProperty('discussion_final')
    expect(run.port.conclude).not.toHaveBeenCalled()
  })

  it('closes the discussion on the text it concluded with', async () => {
    const run = makeDiscussionRun({ responses: [reply('Both use CSV.', true)] })
    await run.start()
    expect(run.sent()[0]).toMatchObject({
      body: 'Both use CSV.',
      metadata: { discussion_final: true }
    })
    expect(run.port.conclude).toHaveBeenCalledWith({
      delegationId: DELEGATION_ID,
      resultText: 'Both use CSV.'
    })
    expect(run.delegations.complete).not.toHaveBeenCalled()
  })

  it('leaves a conclusion both owners must approve open, on the word of the bot alone', async () => {
    const run = makeDiscussionRun({
      responses: [
        '<discussion_reply final="true" approval="required">Ann sends the draft.</discussion_reply>'
      ]
    })
    await run.start()
    expect(run.sent()[0]).toMatchObject({
      body: 'Ann sends the draft.',
      metadata: { discussion_final: true, discussion_needs_approval: true }
    })
    expect(run.port.conclude).not.toHaveBeenCalled()
  })

  it.each([
    ['an amount', 'Finance keeps $60k.'],
    ['a percentage about money', 'We agree on a 15% discount.'],
    ['a date', 'The launch is on March 3.']
  ])('asks for approval of a conclusion with %s that the bot did not mark', async (_name, text) => {
    const run = makeDiscussionRun({ responses: [reply(text, true)] })
    const done = run.start()
    await run.pending()
    run.answerOnCard({ decision: 'approve' })
    await done
    expect(run.sent()[0]).toMatchObject({
      body: text,
      metadata: { discussion_final: true, discussion_needs_approval: true }
    })
    expect(run.port.conclude).not.toHaveBeenCalled()
  })

  it('asks no approval for an amount in a turn that concludes nothing', async () => {
    const run = makeDiscussionRun({ responses: [reply('How about $60k?')] })
    const done = run.start()
    await run.pending()
    run.answerOnCard({ decision: 'approve' })
    await done
    expect(run.sent()[0]!.metadata).not.toHaveProperty('discussion_needs_approval')
  })

  it('shows the owner the exact text that names an amount, and sends it once shared', async () => {
    const run = makeDiscussionRun({ responses: [reply('Ours costs $40k, so use Parquet.')] })
    const done = run.start()
    const pending = await run.pending()
    expect(pending).toMatchObject({
      kind: 'discussion_disclosure',
      promptId: `disclose:${RUN_ID}:1`,
      title: "Share this with Ann's Bot?",
      requestText: 'Ours costs $40k, so use Parquet.',
      disclosure: { sources: [], usesOwnerAnswer: false, contains: ['amount'], blocked: false }
    })
    expect(run.sent()).toEqual([])
    run.answerOnCard({ decision: 'approve' })
    await done
    expect(run.sent()[0]!.body).toBe('Ours costs $40k, so use Parquet.')
    expect(run.ledger.at(-1)).toMatchObject({ kind: 'outgoing', level: 'L1', decision: 'shared' })
  })

  it('sends a text typed on the Bot Item only once the owner has seen it as the turn', async () => {
    const run = makeDiscussionRun({ responses: [reply('It is $40k.')] })
    const done = run.start()
    await run.pending()
    run.answerOnItem({ text: "Share this with Ann's Bot? → It is large enough for Parquet." })
    await vi.waitUntil(() => run.registry.list()[0]?.promptId === `disclose:${RUN_ID}:2`)
    expect(run.registry.list()[0]!.requestText).toBe('It is large enough for Parquet.')
    expect(run.sent()).toEqual([])
    run.answerOnItem({ text: 'Share' })
    await done
    expect(run.sent().map(({ body }) => body)).toEqual(['It is large enough for Parquet.'])
    expect(run.ledger.at(-1)).toMatchObject({ decision: 'edited' })
  })

  it.each(['ok', 'Yes', 'yes, send it', '\u597d\u7684', '\ud83d\udc4d'])(
    'never sends the short reply "%s" from the Bot Item, and asks again',
    async (text) => {
      const run = makeDiscussionRun({ responses: [reply('It is $40k.')] })
      const done = run.start()
      await run.pending()
      run.answerOnItem({ text })
      await vi.waitUntil(() => run.registry.list()[0]?.promptId === `disclose:${RUN_ID}:2`)
      expect(run.registry.list()[0]!.requestText).toBe('It is $40k.')
      expect(JSON.stringify(run.items.set.mock.calls.at(-1))).toContain('Your reply was not sent.')
      expect(run.sent()).toEqual([])
      run.answerOnItem({ text: ' share. ' })
      await done
      expect(run.sent().map(({ body }) => body)).toEqual(['It is $40k.'])
    }
  )

  it('takes no "Share" for blocked text, typed or edited in, and checks what replaces it', async () => {
    const run = makeDiscussionRun({ responses: [reply('It is in /Users/olive/export.csv')] })
    const done = run.start()
    const next = async (count: number): Promise<void> => {
      await vi.waitUntil(() => run.registry.list()[0]?.promptId === `disclose:${RUN_ID}:${count}`)
      expect(run.registry.list()[0]!.disclosure?.blocked).toBe(true)
      expect(run.sent()).toEqual([])
    }
    await next(1)
    run.answerOnItem({ text: 'Share' })
    await next(2)
    run.answerOnCard({ decision: 'approve', guidance: 'Share' })
    await next(3)
    run.answerOnItem({ text: 'You can find it at ~/export.csv today.' })
    await next(4)
    run.answerOnItem({ text: 'keep private' })
    await vi.waitUntil(() => run.turns.length === 2)
    await done
    expect(run.sent()).toEqual([])
    expect(run.ledger.at(-1)).toMatchObject({ level: 'L2', decision: 'kept_private' })
  })

  it('asks the bot for another version when kept private, then sends a fixed line', async () => {
    const run = makeDiscussionRun({
      responses: [reply('It is $40k.'), reply('It is $4k less.', true)]
    })
    const done = run.start()
    await run.pending()
    run.answerOnItem({ text: 'Keep private' })
    const second = await run.pending()
    expect(second.promptId).toBe(`disclose:${RUN_ID}:2`)
    expect(run.turns[1]!.prompt).toContain('Your owner did not approve sharing that.')
    run.answerOnCard({ decision: 'deny' })
    await done
    expect(run.sent()).toHaveLength(1)
    expect(run.sent()[0]!.body).toBe(
      "I can't share the details behind this yet. I'll check with Olive."
    )
    expect(run.sent()[0]!.metadata).not.toHaveProperty('discussion_final')
    expect(run.port.conclude).not.toHaveBeenCalled()
  })

  it('never sends blocked text, whoever approves it', async () => {
    const run = makeDiscussionRun({ responses: [reply('It is in /Users/olive/export.csv')] })
    const done = run.start()
    const first = await run.pending()
    expect(first).toMatchObject({ disclosure: { blocked: true, contains: ['local_path'] } })
    expect(first.detail).toContain('a file path on this computer')
    run.answerOnCard({ decision: 'approve' })
    await run.pending()
    run.answerOnCard({ decision: 'approve', guidance: 'See ~/export.csv' })
    await run.pending()
    expect(run.sent()).toEqual([])
    run.answerOnCard({ decision: 'approve', guidance: 'It is ready.' })
    await done
    expect(run.sent().map(({ body }) => body)).toEqual(['It is ready.'])
  })

  it('asks the owner a question, and holds what follows for them', async () => {
    const run = makeDiscussionRun({
      responses: [
        '<discussion_ask_owner>Is Friday fine?</discussion_ask_owner>',
        '<discussion_ask_owner>Really?</discussion_ask_owner>',
        reply('Yes, that works.')
      ]
    })
    const done = run.start()
    expect(await run.pending()).toMatchObject({ kind: 'question', detail: 'Is Friday fine?' })
    run.answerOnCard({ decision: 'approve', guidance: 'Yes, Friday' })
    expect((await run.pending()).detail).toBe('Based on: your answer')
    expect(run.turns[1]!.prompt).toContain('<owner_answer>\nYes, Friday\n</owner_answer>')
    expect(run.turns[2]!.prompt).toContain('You already asked your owner this turn')
    run.answerOnCard({ decision: 'approve' })
    await done
    expect(run.sent()[0]!.body).toBe('Yes, that works.')
  })

  it('gives the run up when the owner does not answer in time', async () => {
    const run = makeDiscussionRun({ responses: [reply('It is $40k.')], ownerWaitMs: 5 })
    await run.start()
    expect(run.port.cancelRun).toHaveBeenCalledWith(RUN_ID)
    expect(run.sent()).toEqual([])
    expect(run.api.completeAgentRun).not.toHaveBeenCalled()
  })

  it('asks no other bot of the owner: a turn has no private sources', async () => {
    const run = makeDiscussionRun({ responses: [CONSULT, reply('Ok.')] })
    await run.start()
    expect(run.turns[1]!.prompt).toContain('No other bot')
    expect(run.sent()[0]!.body).toBe('Ok.')
  })

  it('takes plain text as the reply only while nothing private was heard', async () => {
    const open = makeDiscussionRun({ responses: ['Use CSV.'] })
    await open.start()
    expect(open.sent()[0]!.body).toBe('Use CSV.')

    const informed = makeDiscussionRun({
      responses: ['It said 40 GB.', 'It said 40 GB.'],
      ledger: [CONSENT, CONSULTED]
    })
    await informed.start()
    expect(informed.turns[1]!.prompt).toContain('could not be read')
    expect(informed.sent()).toEqual([])
    expect(informed.api.completeAgentRun).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ outcome: 'quiet' })
    )
    expect(informed.delegations.decline).not.toHaveBeenCalled()
  })
})

describe('consent to a discussion', () => {
  it("asks the invitee's owner once, and remembers it with their private instructions", async () => {
    const run = makeDiscussionRun({ responses: [reply('Hello.')], ledger: [], turnIndex: 1 })
    const done = run.start()
    expect(await run.pending()).toMatchObject({
      kind: 'non_owner_request',
      title: "Discussion from Ann's Peer Bot: Export format"
    })
    expect(run.turns).toEqual([])
    run.answerOnCard({ decision: 'approve', guidance: 'Prefer CSV' })
    await done
    expect(run.ledger[0]).toEqual({ kind: 'consent', guidance: 'Prefer CSV' })
    expect(run.turns[0]!.prompt).toContain('Prefer CSV')
    expect(run.delegations.accept).toHaveBeenCalledTimes(1)
  })

  it('asks again on a later turn when this computer has no record', async () => {
    const run = makeDiscussionRun({ responses: [], ledger: [], turnIndex: 5 })
    const done = run.start()
    await run.pending()
    run.answerOnCard({ decision: 'deny' })
    await done
    expect(run.turns).toEqual([])
    expect(run.sent()).toEqual([])
    expect(run.delegations.decline).toHaveBeenCalledTimes(1)
    expect(run.items.close).toHaveBeenCalledWith(
      'item_1',
      'canceled',
      'Declined by owner',
      expect.anything(),
      expect.anything()
    )
  })

  it("gives the opening bot its owner's private brief", async () => {
    const run = makeDiscussionRun({
      responses: [reply('Hello.')],
      ledger: [{ kind: 'consent', brief: 'We can wait two weeks' }],
      role: 'initiator',
      turnIndex: 2
    })
    await run.start()
    expect(run.turns[0]!.prompt).toContain('We can wait two weeks')
    expect(run.registry.list()).toEqual([])
  })
})

describe('the agent behind a discussion turn', () => {
  it.each(BOT_AGENTS)('runs on %s with its own tools', async (agent) => {
    const run = makeDiscussionRun({ responses: [reply('It is large.')], agent })
    await run.start()
    expect(run.turns.map(({ bot }) => bot.agent)).toEqual([agent])
    expect(run.turns[0]!.policy).toMatchObject({
      allowShellExec: true,
      allowMcpServers: true,
      allowPublicWeb: true,
      disallowedTools: []
    })
    expect(run.sent()).toHaveLength(1)
  })

  it.each(['claude', 'codex', 'antigravity', 'openai-dots', 'gemini'] as const)(
    'still holds an amount for the owner on %s',
    async (agent) => {
      const run = makeDiscussionRun({ responses: [reply('It costs $40k.')], agent })
      const done = run.start()
      expect(await run.pending()).toMatchObject({ kind: 'discussion_disclosure' })
      expect(run.sent()).toEqual([])
      run.answerOnCard({ decision: 'approve' })
      await done
      expect(run.sent()).toHaveLength(1)
    }
  )

  it.each(['antigravity', 'codex', 'gemini'] as const)('fails over to %s', async (agent) => {
    const run = makeDiscussionRun({
      responses: [
        () => {
          throw new Error('You have hit your usage limit.')
        },
        reply('Use CSV.')
      ],
      failoverTo: agent
    })
    await run.start()
    expect(run.turns).toHaveLength(2)
    expect(run.sent()).toHaveLength(1)
  })
})

describe('a discussion run that does not finish', () => {
  it('stops on cancel without declining or closing anything', async () => {
    const run = makeDiscussionRun({ responses: [reply('It is $40k.')] })
    const done = run.start()
    await run.pending()
    await run.runner.cancelActiveRun(RUN_ID)
    await done
    expect(run.registry.list()).toEqual([])
    expect(run.sent()).toEqual([])
    expect(run.delegations.decline).not.toHaveBeenCalled()
    expect(run.items.close).not.toHaveBeenCalled()
    expect(run.api.completeAgentRun).not.toHaveBeenCalled()
  })

  it('reports a failure to the server and the owner, never to the chat', async () => {
    const run = makeDiscussionRun({ responses: [] })
    await run.start()
    expect(run.sent()).toEqual([])
    expect(run.api.completeAgentRun).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ outcome: 'failed' })
    )
    expect(run.onTurnFailed).toHaveBeenCalledWith(expect.objectContaining({ botId: SELF_BOT }))
    expect(run.delegations.decline).not.toHaveBeenCalled()
    expect(run.items.close).not.toHaveBeenCalled()
  })

  it('has no authority of its owner even when the server says they asked', async () => {
    const run = makeDiscussionRun({ responses: [reply('Hi.')], requester: OWNER })
    await run.start()
    expect(run.turns[0]!.policy).toMatchObject({
      isOwnerRequest: false,
      confined: true,
      allowLocalWorkerDispatch: false
    })
  })

  it('refuses to run without the discussion port', async () => {
    const run = makeDiscussionRun({ responses: [reply('Hi.')], withPort: false })
    await run.start()
    expect(run.turns).toEqual([])
    expect(run.sent()).toEqual([])
    expect(run.api.completeAgentRun).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ outcome: 'failed' })
    )
  })

  it('sends nothing it cannot record', async () => {
    const run = makeDiscussionRun({ responses: [reply('Use CSV.')] })
    run.port.ledger.add.mockRejectedValueOnce(new Error('disk full'))
    await run.start()
    expect(run.turns).toHaveLength(1)
    expect(run.sent()).toEqual([])
  })
})
