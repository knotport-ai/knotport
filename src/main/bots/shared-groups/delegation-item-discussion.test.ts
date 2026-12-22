import { describe, expect, it, vi } from 'vitest'
import { BotIdSchema } from '../../../shared/conversations/chat-view'
import type { DelegationSnapshot } from '../../../shared/conversations/delegation-wire'
import { DiscussionItemStatus } from './delegation-item-discussion'
import type { SharedGroupBotItemProjector } from './shared-group-bot-item-projector'

const INITIATOR = BotIdSchema.parse('bot_initiator')
const INVITEE = BotIdSchema.parse('bot_invitee')

function setUp() {
  const projector = { markWorking: vi.fn(), markWaiting: vi.fn(), markNeedsOwner: vi.fn() }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the status calls and reads only these members.
  const status = new DiscussionItemStatus(projector as unknown as SharedGroupBotItemProjector)
  const sync = (botId: typeof INITIATOR, discussion: object | undefined, state = 'accepted') =>
    status.sync(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the status calls and reads only these members.
      {
        delegation_id: 'd1',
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
