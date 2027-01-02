import { describe, expect, it, vi } from 'vitest'
import { BotIdSchema } from '../../../shared/conversations/chat-view'
import type { DelegationSnapshot } from '../../../shared/conversations/delegation-wire'
import { DiscussionItemStatus } from './delegation-item-discussion'
import { AccountIdSchema } from '../../../shared/conversations/people'
import type { SharedGroupBotItemProjector } from './shared-group-bot-item-projector'

const INITIATOR = BotIdSchema.parse('bot_initiator')
const INVITEE = BotIdSchema.parse('bot_invitee')

const OPENER = AccountIdSchema.parse('acct_11111111111111111111111111111111')
const INVITED = AccountIdSchema.parse('acct_22222222222222222222222222222222')

function setUp() {
  const projector = { markWorking: vi.fn(), markWaiting: vi.fn(), markNeedsOwner: vi.fn() }
  const status = new DiscussionItemStatus(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the status calls and reads only these members.
    projector as unknown as SharedGroupBotItemProjector,
    (id) => (id === OPENER ? 'Olive' : 'Ann')
  )
  const sync = (botId: typeof INITIATOR, discussion: object | undefined, state = 'accepted') =>
    status.sync(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the status calls and reads only these members.
      {
        delegation_id: 'd1',
        from_bot_id: INITIATOR,
        from_account_id: OPENER,
        to_bot_id: INVITEE,
        to_account_id: INVITED,
        state,
        ...(discussion
          ? {
              discussion: {
                thread_id: 't',
                topic: 'Export format',
                phase: 'active',
                turn_count: 6,
                turn_budget: 6,
                max_turns: 20,
                initiator_bot_id: INITIATOR,
                invitee_bot_id: INVITEE,
                next_speaker_bot_id: INVITEE,
                expires_at: '2026-12-10T00:00:00Z',
                version: 1,
                ...discussion
              }
            }
          : {})
      } as unknown as DelegationSnapshot,
      { itemUid: 'item', botId, sessionId: 's' }
    )
  return { projector, sync }
}

describe('the Bot Item of an open discussion', () => {
  it('is in progress while the bots talk', async () => {
    const { projector, sync } = setUp()
    expect(await sync(INITIATOR, {})).toBe(true)
    expect(await sync(INITIATOR, { version: 2 })).toBe(true)
    expect(projector.markWorking).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['budget', INITIATOR, INVITEE],
    ['owner', INVITEE, INITIATOR],
    ['stalled', INVITEE, INITIATOR]
  ])('needs one owner when paused as %s', async (reason, asked, other) => {
    const { projector, sync } = setUp()
    const paused = { phase: 'paused', pause_reason: reason }
    await sync(asked, paused)
    await sync(asked, paused)
    expect(projector.markNeedsOwner).toHaveBeenCalledTimes(1)
    expect(projector.markWaiting).not.toHaveBeenCalled()
    await sync(other, paused)
    expect(projector.markNeedsOwner).toHaveBeenCalledTimes(1)
    expect(projector.markWaiting).toHaveBeenCalledTimes(1)
  })

  it('needs each owner who has not approved the agreement, and waits for the other after', async () => {
    const { projector, sync } = setUp()
    const paused = (approved: string[], version: number) => ({
      phase: 'paused',
      pause_reason: 'approval',
      version,
      approval: {
        required_account_ids: [OPENER, INVITED],
        approved: approved.map((account_id) => ({ account_id }))
      }
    })
    await sync(INITIATOR, paused([], 1))
    await sync(INVITEE, paused([], 1))
    expect(projector.markNeedsOwner).toHaveBeenCalledTimes(2)
    expect(projector.markNeedsOwner).toHaveBeenLastCalledWith(
      expect.objectContaining({
        question: 'Approve what the bots agreed on?',
        context: expect.stringContaining('from the discussion in the chat')
      })
    )
    // The report on the agreement raises the version; the owner is not asked again.
    await sync(INITIATOR, paused([], 2))
    expect(projector.markNeedsOwner).toHaveBeenCalledTimes(2)
    await sync(INITIATOR, paused([OPENER], 3))
    // The item stops asking before it waits: the store refuses to turn a question into a wait.
    expect(projector.markWorking.mock.invocationCallOrder[0]).toBeLessThan(
      projector.markWaiting.mock.invocationCallOrder[0]!
    )
    expect(projector.markWaiting).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ waitNote: 'Waiting for Ann to approve', waitsOn: 'person' })
    )
    await sync(INVITEE, paused([OPENER], 3))
    expect(projector.markNeedsOwner).toHaveBeenCalledTimes(2)
  })

  it('needs the owner an open question waits for, and only them', async () => {
    const { projector, sync } = setUp()
    const paused = {
      phase: 'paused',
      pause_reason: 'question',
      question_counts: { open: 1, answered: 0, open_for_account_ids: [INVITED] }
    }
    await sync(INVITEE, paused)
    await sync(INVITEE, { ...paused, version: 2 })
    expect(projector.markNeedsOwner).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ question: 'The bots need an answer from you' })
    )
    await sync(INITIATOR, paused)
    expect(projector.markWaiting).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ waitNote: 'Waiting for Ann to answer', waitsOn: 'person' })
    )
  })

  it('waits for a bot that is offline, which resumes by itself', async () => {
    const { projector, sync } = setUp()
    await sync(INITIATOR, { phase: 'paused', pause_reason: 'bot_offline' })
    expect(projector.markNeedsOwner).not.toHaveBeenCalled()
    expect(projector.markWaiting).toHaveBeenCalledTimes(1)
  })

  it('only waits when an admin, or a reason it does not know, paused it', async () => {
    const { projector, sync } = setUp()
    await sync(INITIATOR, { phase: 'paused', pause_reason: 'admin' })
    await sync(INVITEE, { phase: 'paused', pause_reason: 'something_new' })
    expect(projector.markNeedsOwner).not.toHaveBeenCalled()
    expect(projector.markWaiting).toHaveBeenCalledTimes(2)
  })

  it('leaves ordinary and settled delegations to the usual mapping', async () => {
    const { sync } = setUp()
    expect(await sync(INITIATOR, undefined)).toBe(false)
    expect(await sync(INITIATOR, { phase: 'closed' }, 'completed')).toBe(false)
  })
})
