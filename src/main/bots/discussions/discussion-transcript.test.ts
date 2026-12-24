import { describe, expect, it, vi } from 'vitest'
import type { ClaimedAgentRunSnapshot } from '../../../shared/conversations/agent-run-wire'
import type { ChatService } from '../../people/chat/chat-service'
import { readDiscussionTranscript } from './discussion-transcript'

const turn = (index: number, senderBotId: string, extra: object = {}) => ({
  serverId: `m${index}`,
  senderKind: 'bot',
  senderBotId,
  deletedAt: null,
  body: `${senderBotId} ${index}`,
  metadata: { discussion_id: 'd1', discussion_turn: index },
  ...extra
})

const PAIR = {
  delegation_id: 'd1',
  thread_id: 't',
  peer_bot_id: 'bot_peer',
  origin_message_id: 'origin'
}
const DISCUSSION = { ...PAIR, role: 'invitee', turn_index: 4 }

function read(pages: object[][], identity: object = { discussion: DISCUSSION }) {
  const history = vi.fn(async (_id: string, options: { beforeSequence?: number }) => {
    const page = options.beforeSequence ?? 0
    const hasMore = page + 1 < pages.length
    return {
      ok: true,
      value: { messages: pages[page]!, hasMore, nextBeforeSequence: hasMore ? page + 1 : null }
    }
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the transcript reads only these members.
  const chat = { snapshot: () => ({ status: 'off' }), history } as unknown as ChatService
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the transcript reads only these members.
  const claimed = {
    conversation_id: 'c1',
    bot_id: 'bot_self',
    frozen_identity: {
      requester_display_name: 'Ann',
      owner_account_id: 'acct_me',
      ...identity
    }
  } as unknown as ClaimedAgentRunSnapshot
  return {
    history,
    result: readDiscussionTranscript({
      chat,
      claimed,
      resolveBotName: (_conversation, botId) => (botId === 'bot_self' ? 'Self' : null),
      resolveAccountName: () => 'Olive'
    })
  }
}

describe('readDiscussionTranscript', () => {
  it('reads what an owner who took over wrote as their side’s turn, and nobody else’s', async () => {
    const written = (index: number, senderId: string, extra: object = {}) =>
      turn(index, 'bot_none', {
        senderKind: 'person',
        senderBotId: null,
        senderId,
        body: `${senderId} ${index}`,
        metadata: { discussion_id: 'd1', discussion_turn: index, discussion_speaker: 'person' },
        ...extra
      })
    const { result } = read(
      [
        [
          written(3, 'acct_me'),
          written(2, 'acct_peer'),
          written(1, 'acct_other'),
          // A person's message without the server's mark is not a turn, whoever wrote it.
          written(1, 'acct_me', { metadata: { discussion_id: 'd1', discussion_turn: 1 } }),
          { ...turn(0, 'bot_peer'), serverId: 'origin', body: 'Which one?' }
        ]
      ],
      { discussion: DISCUSSION, requester_account_id: 'acct_peer' }
    )
    expect((await result).turns).toEqual([
      { index: 2, own: false, text: 'acct_peer 2' },
      { index: 3, own: true, text: 'acct_me 3' }
    ])
  })

  it('pages back to the opening message and puts the turns in order', async () => {
    const { history, result } = read([
      [turn(3, 'bot_self'), turn(2, 'bot_peer')],
      [turn(1, 'bot_self'), { ...turn(0, 'bot_peer'), serverId: 'origin', body: ' Which one? ' }],
      [turn(1, 'bot_self', { body: 'older than the opening' })]
    ])
    expect(await result).toEqual({
      opening: 'Which one?',
      turns: [
        { index: 1, own: true, text: 'bot_self 1' },
        { index: 2, own: false, text: 'bot_peer 2' },
        { index: 3, own: true, text: 'bot_self 3' }
      ],
      botName: 'Self',
      ownerName: 'Olive',
      peerBotName: 'the other bot',
      peerOwnerName: 'Ann'
    })
    expect(history).toHaveBeenCalledTimes(2)
  })

  it('gives a report every turn there was', async () => {
    const { result } = read([[turn(1, 'bot_peer'), turn(2, 'bot_self'), turn(3, 'bot_peer')]], {
      discussion_report: { ...PAIR, kind: 'agreed', turn_count: 2 }
    })
    expect((await result).turns.map(({ index }) => index)).toEqual([1, 2])
  })

  it('goes by the sender when one bot speaks twice in a row', async () => {
    const { result } = read([[turn(1, 'bot_self'), turn(2, 'bot_self'), turn(3, 'bot_peer')]])
    expect((await result).turns.map(({ own }) => own)).toEqual([true, true, false])
  })

  it('leaves out turns not written by the pair, of another discussion, deleted, or still to come', async () => {
    const { result } = read([
      [
        turn(1, 'bot_other'),
        turn(1, 'bot_peer', { senderKind: 'person' }),
        turn(2, 'bot_peer', { metadata: { discussion_id: 'd2', discussion_turn: 2 } }),
        turn(3, 'bot_peer', { deletedAt: '2026-12-09T19:00:00Z' }),
        turn(4, 'bot_peer')
      ]
    ])
    expect((await result).turns).toEqual([])
  })
})
