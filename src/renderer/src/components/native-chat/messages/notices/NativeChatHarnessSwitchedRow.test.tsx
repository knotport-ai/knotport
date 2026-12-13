// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { AGENT_SESSION_TURN_NOTICE_PRESENTATION } from '../../../../../../shared/agent-session/journal/agent-session-turn-notice'
import { structuredAgentSessionStatusBlock } from '../../../../../../shared/agent-session/view/structured-agent-session-status-block'
import { nativeChatNoticeLook } from '../../../../../../shared/native-chat/transcript/notices/native-chat-notice'
import { AGENT_SESSION_HARNESS_SWITCHED_PRESENTATION } from '../../../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch'
import { buildNativeChatTranscriptSlots } from '../../conversation/slots/native-chat-transcript-slots'
import { NativeChatNoticeRow } from './NativeChatNoticeRow'

afterEach(() => {
  cleanup()
})

describe('harness-switched inline notice', () => {
  it('projects a persisted harness-switched status item into the inline divider row', () => {
    const block = structuredAgentSessionStatusBlock({
      kind: 'status',
      presentation: AGENT_SESSION_HARNESS_SWITCHED_PRESENTATION,
      text: 'Switched from Claude to Codex',
      harnessSwitch: {
        fromAgent: 'claude',
        toAgent: 'codex',
        toModel: 'gpt-6.2-sol'
      }
    })

    expect(nativeChatNoticeLook(block)).toEqual({
      kind: 'harness-switched',
      fromAgent: 'claude',
      toAgent: 'codex',
      toModel: 'gpt-6.2-sol'
    })

    render(<NativeChatNoticeRow block={block} />)
    const separator = screen.getByRole('separator', { name: 'Switched from Claude to Codex' })
    expect(separator.textContent).toContain('Claude')
    expect(separator.textContent).toContain('Codex')
  })

  it('folds an adjacent provider failover notice into the harness-switched divider to avoid double-stacked notices', () => {
    const switchBlock = structuredAgentSessionStatusBlock({
      kind: 'status',
      presentation: AGENT_SESSION_HARNESS_SWITCHED_PRESENTATION,
      text: 'Switched from Claude to Codex',
      harnessSwitch: {
        fromAgent: 'claude',
        toAgent: 'codex'
      }
    })
    const failoverBlock = structuredAgentSessionStatusBlock({
      kind: 'status',
      presentation: AGENT_SESSION_TURN_NOTICE_PRESENTATION,
      tone: 'notice',
      text: 'Switched to Codex (Claude reached its usage limit)'
    })

    const slots = buildNativeChatTranscriptSlots({
      messages: [
        {
          id: 'knotport:idle-provider-switch:1',
          role: 'system',
          source: 'transcript',
          blocks: [switchBlock],
          timestamp: 1
        },
        {
          id: 'knotport:auto-provider-failover:1:codex',
          role: 'system',
          source: 'transcript',
          blocks: [failoverBlock],
          timestamp: 2
        }
      ],
      turnKeys: [undefined, undefined],
      liveTurnKey: undefined,
      receipts: new Map(),
      turnStatuses: { active: null, completedByTurn: {} },
      turnDiffs: new Map(),
      expandedTurnKeys: new Set(),
      isWorking: false,
      lifecycleWorking: false
    })

    expect(slots).toHaveLength(1)
    expect(slots[0]?.kind).toBe('message')
    const mergedSlot = slots[0]?.kind === 'message' ? slots[0] : null
    expect(mergedSlot?.failoverReason).toBe('Claude reached its usage limit')

    render(
      <NativeChatNoticeRow
        block={switchBlock}
        messageId="knotport:idle-provider-switch:1"
        failoverReason={mergedSlot?.failoverReason}
      />
    )
    const separator = screen.getByRole('separator', {
      name: 'Switched from Claude to Codex. Claude reached its usage limit'
    })
    expect(separator.textContent).toContain('Claude')
    expect(separator.textContent).toContain('Codex')
    expect(separator.textContent).toContain('Claude reached its usage limit')
  })

  it('does not misclassify an ordinary status notice as a harness switch', () => {
    const block = structuredAgentSessionStatusBlock({
      kind: 'status',
      text: 'Context compacted',
      presentation: 'compaction'
    })
    expect(nativeChatNoticeLook(block)).toEqual({ kind: 'compaction', failure: null })
  })
})
