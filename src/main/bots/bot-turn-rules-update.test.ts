import { expect, it, vi } from 'vitest'
import { AGENT_STATUS_RULE } from '../../shared/orchestration/mailbox/agent-status-rule'
import { botRulesKey, withBotRulesUpdate } from './bot-turn-rules-update'
import { botRulesSections, buildBotPreamble } from './bot-preamble'
import { withoutHeldMailRule } from './bot-mail-rule'
import { botRequestPayload } from './bot-request-view'
import { formatMessageBannerWithContent } from '../runtime/orchestration/mailbox/formatting/message-formatting'
import { withConversationNotes } from '../runtime/orchestration/mailbox/structured-mail/structured-mail-source'

const { block, tools, rules } = botRulesSections('codex')
const current = { name: 'Docs', block }
const key = botRulesKey(current)
const delta = (held: string | null, keep = vi.fn()) =>
  withBotRulesUpdate({ ...current, held, recorded: held, rebuilt: false }, held, null, keep)

it('updates name, Tools and Rules independently and retries until acknowledged', () => {
  const keep = vi.fn()
  const old = botRulesKey({ ...current, name: 'Prior' })
  const plan = delta(old, keep)
  expect(key.length).toBeLessThanOrEqual(128)
  expect(plan?.text).toContain('Your name is Docs')
  expect(plan?.text).not.toContain('## Tools')
  expect(plan?.text).not.toContain('## Rules')
  plan?.given({ instructionsRecorded: false })
  expect(keep).not.toHaveBeenCalled()
  plan?.given({ instructionsRecorded: true })
  expect(keep).toHaveBeenCalledWith(expect.objectContaining({ held: key, recorded: key }))
  expect(delta(key)).toBeNull()
  const toolsOnly = delta(botRulesKey({ ...current, block: `## Tools\n\nold\n\n${rules}` }))
  expect(toolsOnly?.text).toContain(tools)
  expect(toolsOnly?.text).not.toContain(rules)
  const rulesOnly = delta(botRulesKey({ ...current, block: `${tools}\n\n## Rules\n\nold` }))
  expect(rulesOnly?.text).toContain(rules)
  expect(rulesOnly?.text).not.toContain(tools)
  for (const unknown of [null, 'v2', 'bot-v3:bad']) {
    expect(delta(unknown)?.text).toContain(block)
  }
})

it.each(['codex', 'claude', 'antigravity', 'gemini'] as const)(
  'keeps %s startup rules and defers specialty recipes',
  (agent) => {
    const text = buildBotPreamble({ agent, name: 'Docs', soul: null, memory: null })
    expect(Buffer.byteLength(text)).toBeLessThan(20000)
    for (const rule of [
      AGENT_STATUS_RULE,
      'Non-owner',
      'MEMORY.md',
      'NO_REPLY',
      '--status needs-you',
      '--item',
      '--reference bots',
      'trigger-options --source github'
    ]) {
      expect(text).toContain(rule)
    }
    expect(text).not.toContain('fix attempt <k>')
  }
)

it.each(['question', 'handoff'] as const)(
  'keeps one platform reply and provenance for %s, dropping only a confirmed rule',
  (purpose) => {
    const id = 'msg_123456789abc'
    const sender = 'term_sender'
    const payload = botRequestPayload(
      {
        purpose,
        fromBotId: 'a',
        fromBotName: 'Scout',
        toBotId: 'b',
        toBotName: 'Docs',
        askers: [{ kind: 'owner' }],
        depth: 1,
        request: null,
        conversation: null
      },
      id,
      sender
    )
    const { text, content } = formatMessageBannerWithContent(
      {
        id,
        from_handle: sender,
        to_handle: 'term_reader',
        run_id: 'run_1',
        type: purpose,
        subject: 'Audit',
        body: 'Check.',
        payload,
        priority: 'normal',
        thread_id: null,
        read: 0,
        sequence: 1,
        created_at: '',
        delivered_at: null,
        sender_pane_key: null,
        whole_offer_operation_id: null
      },
      { cliCommand: 'knotport-dev' }
    )
    expect(text.match(/orchestration reply/g)).toHaveLength(1)
    expect(text).toContain(
      `knotport-dev orchestration reply --id ${id} --from term_reader --body '...'`
    )
    expect(payload).toContain('Scout')
    expect(payload).toContain('your owner')
    expect(payload).toContain('answerAppears')
    const from = {
      kind: 'agent' as const,
      senders: [],
      orchestration: {
        message: 'mail-notice' as const,
        mailbox: 'term_reader',
        dispatchId: null,
        messages: [{ messageId: id, runId: 'run_1', from: sender, content }]
      }
    }
    const [blocks] = withConversationNotes(
      text,
      from,
      {
        cliCommand: 'knotport-dev',
        conversationPlace: () => ({ place: 'a thread', answersThere: false })
      },
      sender
    )
    const message = { kind: 'message' as const, role: 'user' as const, from, blocks: blocks! }
    expect(blocks?.[0]?.text).toContain(AGENT_STATUS_RULE)
    expect(withoutHeldMailRule(message, null, key)).toBe(message)
    expect(withoutHeldMailRule(message, key, 'different')).toBe(message)
    const held = withoutHeldMailRule(message, key, key)
    expect(held.blocks).toEqual([
      {
        type: 'text',
        text: `${
          text
        }\n\n[Knotport: this mail did not come from a thread, so your final message stays in Knotport.]`
      }
    ])
  }
)
