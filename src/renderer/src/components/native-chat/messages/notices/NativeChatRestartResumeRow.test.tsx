// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n/i18n'
import zh from '@/i18n/locales/zh.json'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import {
  AGENT_SESSION_RESTART_CONTINUATION_MESSAGE,
  AGENT_SESSION_RESTART_CONTINUATION_NOTE,
  AGENT_SESSION_RESTART_CONTINUATION_PRESENTATION,
  AGENT_SESSION_RESTART_CONTINUATION_REFUSED_NOTE,
  AGENT_SESSION_RESTART_CONTINUATION_UNCONFIRMED_NOTE,
  AGENT_SESSION_RESTART_NOT_CONNECTED_NOTE
} from '../../../../../../shared/agent-session/lifecycle/stopping/agent-session-restart-continuation'
import {
  AGENT_SESSION_KNOTPORT_STOP_CAUSES,
  AGENT_SESSION_KNOTPORT_STOP_PRESENTATION,
  type AgentSessionKnotportStopCause
} from '../../../../../../shared/agent-session/lifecycle/stopping/agent-session-knotport-stop'
import { structuredAgentSessionStatusBlock } from '../../../../../../shared/agent-session/view/structured-agent-session-status-block'
import { agentJournalItemKey } from '../../../../../../shared/agent-session/journal/agent-session-journal-item-key'
import { RESTART_CONTINUATION_ROW_PREFIX } from '../../../../../../shared/agent-session/lifecycle/stopping/agent-session-stop-row-identity'
import type { NativeChatTurnStatus } from '../../../../../../shared/native-chat/transcript/turns/native-chat-turn-status'
import {
  buildNativeChatTranscriptSlots,
  type NativeChatMessageSlot
} from '../../conversation/slots/native-chat-transcript-slots'
import { NativeChatNoticeRow } from './NativeChatNoticeRow'
import {
  NativeChatKnotportStopContext,
  type NativeChatKnotportStopView
} from './native-chat-knotport-stop-context'

const TURN = 'codex:turn-1'
const AT = new Date(2026, 11, 20, 14, 22).getTime()

function message(
  id: string,
  role: NativeChatMessage['role'],
  block: NativeChatMessage['blocks'][number]
): NativeChatMessage {
  return { id, role, source: 'transcript', timestamp: AT, blocks: [block] }
}

const stop = (cause: AgentSessionKnotportStopCause = 'update') =>
  message('stop', 'system', {
    type: 'text',
    text: 'Host words that must not leak.',
    tone: 'error',
    presentation: AGENT_SESSION_KNOTPORT_STOP_PRESENTATION,
    knotportStop: { cause, turnItemId: TURN }
  })
const note = (text: string, presentation?: string) =>
  message('note', 'system', { type: 'text', text, ...(presentation ? { presentation } : {}) })
const say = (id: string, role: NativeChatMessage['role'], text: string) =>
  message(id, role, { type: 'text', text })

function slotsOf(
  messages: NativeChatMessage[],
  turnKeys: (string | undefined)[] = messages.map(() => undefined),
  completedByTurn: Record<string, NativeChatTurnStatus> = {}
): NativeChatMessageSlot[] {
  return buildNativeChatTranscriptSlots({
    messages,
    turnKeys,
    liveTurnKey: undefined,
    receipts: new Map(),
    turnStatuses: { active: null, completedByTurn },
    turnDiffs: new Map(),
    expandedTurnKeys: new Set(Object.keys(completedByTurn)),
    isWorking: false,
    lifecycleWorking: false
  }).filter((slot): slot is NativeChatMessageSlot => slot.kind === 'message')
}

const VIEW: NativeChatKnotportStopView = {
  hostLabel: 'Local Mac',
  remoteHost: false,
  continueAvailable: true,
  offeredTurnItemId: null,
  continueNow: () => {},
  usageLimitTurnItemId: null,
  continueUsageLimit: () => {}
}
const LIVE = { resuming: false, working: false, askedTurnItemId: null, failedTurnItemId: null }

const viewWith = (view: Partial<NativeChatKnotportStopView>) => ({ ...VIEW, ...view })

function WithView({
  view,
  children
}: {
  view: NativeChatKnotportStopView
  children: React.ReactNode
}) {
  return (
    <NativeChatKnotportStopContext.Provider value={view}>
      {children}
    </NativeChatKnotportStopContext.Provider>
  )
}

/** Draws the transcript's one event through the same fold and notice row the chat uses. */
function renderEvent(
  messages: NativeChatMessage[],
  view: Partial<NativeChatKnotportStopView> = {}
) {
  const slots = slotsOf(messages).filter((slot) => slot.restartResume)
  expect(slots).toHaveLength(1)
  const block = slots[0]!.message.blocks[0]!
  if (block.type !== 'text') {
    throw new Error('An event draws on a text row')
  }
  const { container } = render(
    <TooltipProvider>
      <WithView view={viewWith(view)}>
        <NativeChatNoticeRow
          block={block}
          messageId={slots[0]!.message.id}
          timestamp={AT}
          restartResume={slots[0]!.restartResume}
        />
      </WithView>
    </TooltipProvider>
  )
  return container.querySelector<HTMLElement>('[data-native-chat-restart-resume]')!
}

afterEach(async () => {
  cleanup()
  await i18n.changeLanguage('en')
})

describe('restart event slots', () => {
  it('leaves one event row where the stop, the instruction and the note were', () => {
    const slots = slotsOf([
      say('ask', 'user', 'Check the release'),
      say('partial', 'assistant', 'Checking'),
      stop(),
      say('instruction', 'user', AGENT_SESSION_RESTART_CONTINUATION_MESSAGE),
      say('rest', 'assistant', 'Picking up where I left off'),
      note(AGENT_SESSION_RESTART_CONTINUATION_NOTE, AGENT_SESSION_RESTART_CONTINUATION_PRESENTATION)
    ])
    expect(slots.map((slot) => slot.message.id)).toEqual(['ask', 'partial', 'stop', 'rest'])
    expect(slots[2]!.restartResume).toMatchObject({ cause: 'update', result: 'continued' })
    expect(slots[2]!.estimatedHeight).toBeLessThanOrEqual(26)
  })

  it('keeps the turn bar of the hidden instruction', () => {
    const turnKeys = ['ask', 'ask', 'ask', 'instruction', 'instruction']
    const slots = slotsOf(
      [
        say('ask', 'user', 'Check the release'),
        say('partial', 'assistant', 'Checking'),
        stop(),
        say('instruction', 'user', AGENT_SESSION_RESTART_CONTINUATION_MESSAGE),
        say('rest', 'assistant', 'Picking up where I left off')
      ],
      turnKeys,
      {
        ask: { startedAt: 0, workedSeconds: 14, thinking: false },
        instruction: { startedAt: 0, workedSeconds: 9, thinking: false }
      }
    )
    const instruction = slots.find((slot) => slot.message.id === 'instruction')
    expect(instruction?.drawsMessage).toBe(false)
    expect(instruction?.status?.workedSeconds).toBe(9)
  })
})

describe('restart event row', () => {
  it('Resuming: a spinner and no control', () => {
    const row = renderEvent([stop()], {
      restart: { ...LIVE, resuming: true },
      offeredTurnItemId: null
    })
    expect(row.dataset.nativeChatRestartResume).toBe('resuming')
    expect(row.textContent).toBe('Knotport restarted for an update · Resuming reply…')
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('Resumed: opens its reason and time in place', () => {
    const row = renderEvent([stop(), note(AGENT_SESSION_RESTART_CONTINUATION_NOTE)])
    expect(row.dataset.nativeChatRestartResume).toBe('resumed')
    expect(row.textContent).toContain(
      'Knotport updated on Local Mac · Resumed this reply automatically'
    )
    const toggle = screen.getByRole('button')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText(AGENT_SESSION_RESTART_CONTINUATION_NOTE)).toBeTruthy()
    expect(
      screen.getByText(
        'Knotport on Local Mac restarted for an update while this response was in progress.'
      )
    ).toBeTruthy()
    expect(row.textContent).toContain('2026')
  })

  it('Paused: Continue asks for the cut turn', () => {
    const continueNow = vi.fn()
    const row = renderEvent([stop()], { offeredTurnItemId: TURN, continueNow })
    expect(row.dataset.nativeChatRestartResume).toBe('paused')
    expect(row.textContent).toContain(
      'Knotport restarted for an update on Local Mac · Reply paused'
    )
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(continueNow).toHaveBeenCalledOnce()
  })

  it('Paused with a host that cannot continue: says how to go on', () => {
    renderEvent([stop()], { continueAvailable: false })
    fireEvent.click(screen.getByRole('button'))
    expect(screen.getByText(/You can continue in this conversation\./)).toBeTruthy()
  })

  it('Failed: Retry asks again, and the detail opens apart from it', () => {
    const retryRestart = vi.fn()
    const row = renderEvent([stop(), note(AGENT_SESSION_RESTART_NOT_CONNECTED_NOTE)], {
      retryRestart
    })
    expect(row.dataset.nativeChatRestartResume).toBe('failed')
    expect(row.textContent).toContain("Couldn't resume after Knotport updated")
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(retryRestart).toHaveBeenCalledOnce()
    expect(screen.queryByText(AGENT_SESSION_RESTART_NOT_CONNECTED_NOTE)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Couldn't resume/ }))
    expect(screen.getByText(AGENT_SESSION_RESTART_NOT_CONNECTED_NOTE)).toBeTruthy()
  })

  it('Failed: prefers Continue on the cut, and offers nothing a host would refuse', () => {
    const continueNow = vi.fn()
    renderEvent([stop()], {
      offeredTurnItemId: TURN,
      continueNow,
      restart: { ...LIVE, failedTurnItemId: TURN }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(continueNow).toHaveBeenCalledOnce()
    cleanup()
    renderEvent([stop(), note(AGENT_SESSION_RESTART_CONTINUATION_REFUSED_NOTE)])
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  it('draws a legacy note its journal id names, with no stop beside it', () => {
    const block = structuredAgentSessionStatusBlock(
      { kind: 'status', text: 'Older words' },
      undefined,
      agentJournalItemKey({
        provider: 'knotport',
        clientMessageId: `${RESTART_CONTINUATION_ROW_PREFIX}session:1`
      })
    )
    const row = renderEvent([message('note', 'system', block)])
    expect(row.textContent).toContain('Knotport restarted on Local Mac · Resumed this reply')
    expect(row.textContent).not.toContain('Older words')
  })
})

describe('in Simplified Chinese', () => {
  beforeAll(() => {
    i18n.addResourceBundle('zh', 'translation', zh, true, true)
  })
  afterAll(() => {
    i18n.removeResourceBundle('zh', 'translation')
  })

  const NOTES = [
    { state: 'resumed', text: AGENT_SESSION_RESTART_CONTINUATION_NOTE },
    { state: 'failed', text: AGENT_SESSION_RESTART_CONTINUATION_REFUSED_NOTE },
    { state: 'unconfirmed', text: AGENT_SESSION_RESTART_CONTINUATION_UNCONFIRMED_NOTE },
    { state: 'paused', text: null },
    { state: 'resuming', text: null }
  ]
  const cases = AGENT_SESSION_KNOTPORT_STOP_CAUSES.flatMap((cause) =>
    [false, true].flatMap((remoteHost) => NOTES.map((entry) => ({ cause, remoteHost, ...entry })))
  )

  it.each(cases)('leaks no English: $cause, $state, remote $remoteHost', async (entry) => {
    await i18n.changeLanguage('zh')
    const { text } = entry
    const row = renderEvent([stop(entry.cause), ...(text ? [note(text)] : [])], {
      hostLabel: entry.remoteHost ? null : 'Mac',
      remoteHost: entry.remoteHost,
      continueAvailable: false,
      retryRestart: () => {},
      restart: { ...LIVE, resuming: entry.state === 'resuming' }
    })
    expect(row.dataset.nativeChatRestartResume).toBe(entry.state)
    const toggle = row.querySelector<HTMLElement>('button[aria-expanded]')
    if (toggle) {
      fireEvent.click(toggle)
    }
    const shown = [
      row.textContent,
      ...[...row.querySelectorAll('[aria-label], [title]')].flatMap((node) => [
        node.getAttribute('aria-label'),
        node.getAttribute('title')
      ])
    ].join(' ')
    expect(shown).toMatch(/[\u4e00-\u9fff]/)
    // Product names and the time zone are the only Latin words left. The zone reads GMT+N,
    // or UTC on a UTC host such as a CI runner.
    expect(shown.replace(/Knotport|Mac|GMT|UTC/g, '')).not.toMatch(/[A-Za-z]/)
  })

  it('words each state from the catalog', async () => {
    await i18n.changeLanguage('zh')
    const words = zh.components['native-chat'].notices
    const named = (copy: string) => copy.replace('{{machine}}', 'Mac')
    const line = (rows: NativeChatMessage[], view: Partial<NativeChatKnotportStopView> = {}) => {
      const text = renderEvent(rows, { hostLabel: 'Mac', ...view }).textContent
      cleanup()
      return text
    }
    expect(line([stop()], { restart: { ...LIVE, resuming: true } })).toBe(
      `${words.restartResumeUpdateRestartUnnamed} · ${words.restartResumeResuming}`
    )
    expect(line([stop(), note(AGENT_SESSION_RESTART_CONTINUATION_NOTE)])).toContain(
      `${named(words.restartResumeUpdated)} · ${words.restartResumeResumedAutomatically}`
    )
    expect(line([stop()], { offeredTurnItemId: TURN })).toContain(
      `${named(words.restartResumeUpdateRestart)} · ${words.restartResumePaused}`
    )
    expect(
      line([stop(), note(AGENT_SESSION_RESTART_CONTINUATION_REFUSED_NOTE)], {
        retryRestart: () => {}
      })
    ).toContain(`${words.restartResumeFailedUpdate}${words.restartResumeRetry}`)
  })
})
