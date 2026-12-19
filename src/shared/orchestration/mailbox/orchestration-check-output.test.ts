import { describe, expect, it } from 'vitest'
import {
  formatOrchestrationCheckText,
  withCheckMeter,
  type OrchestrationMessageSummary
} from './orchestration-check-output'

describe('formatOrchestrationCheckText reply guidance', () => {
  const knotportItemMail: OrchestrationMessageSummary = {
    id: 'msg_item_reply_fixture',
    delivery_contract: 'current_delivery',
    type: 'status',
    from_handle: 'knotport:items',
    to_handle: 'knotport_session_id:11111111-1111-4111-8111-111111111111',
    subject: 'Item changed',
    body: 'An item changed.'
  }
  const botItemMail = {
    ...knotportItemMail,
    from_handle: 'knotport_session_id:22222222-2222-4222-8222-222222222222'
  }
  const replyAction = /^\[Reply:\s+\S+\s+orchestration reply --id msg_item_reply_fixture\b/m
  const check = (message: OrchestrationMessageSummary) =>
    formatOrchestrationCheckText({ messages: [message], count: 1 }, message.to_handle ?? '')

  it('omits the raw check reply action for Knotport item mail only', () => {
    expect(check(botItemMail)).toMatch(replyAction)
    expect(check(knotportItemMail)).not.toMatch(replyAction)
  })
})

describe('withCheckMeter', () => {
  const meter =
    '[Knotport meter] elapsed 00:42 · turn 17 · context ~61% (est) · quota claude ok · host ac-full cpu 38% mem ok · slots 2/3 (run 5/8)'

  it("ends every check's text with the host's meter", () => {
    for (const result of [
      { messages: [], count: 0, meter },
      { messages: [], count: 0, timedOut: true, meter },
      { messages: [], count: 0, acknowledged: 'dlv_1', meter }
    ]) {
      const text = withCheckMeter(formatOrchestrationCheckText(result, 'term_1'), result)
      expect(text.split('\n').at(-1)).toBe(meter)
    }
  })

  it('reads a host that sent no meter as all unknown', () => {
    const text = withCheckMeter('No messages.', {})
    expect(text.split('\n').at(-1)).toBe(
      '[Knotport meter] elapsed ? · turn ? · context ? · quota ? · host ? cpu ? mem ? · slots ?/? (run ?/?)'
    )
  })
})
