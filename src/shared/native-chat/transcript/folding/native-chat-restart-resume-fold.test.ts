import { describe, expect, it } from 'vitest'
import {
  AGENT_SESSION_RESTART_CONTINUATION_MESSAGE,
  AGENT_SESSION_RESTART_CONTINUATION_NOTE,
  AGENT_SESSION_RESTART_CONTINUATION_PRESENTATION,
  AGENT_SESSION_RESTART_CONTINUATION_REFUSED_NOTE,
  AGENT_SESSION_RESTART_CONTINUATION_REQUESTED_PRESENTATION,
  AGENT_SESSION_RESTART_CONTINUATION_UNCONFIRMED_NOTE,
  AGENT_SESSION_RESTART_NOT_CONNECTED_NOTE
} from '../../../agent-session/lifecycle/stopping/agent-session-restart-continuation'
import { AGENT_SESSION_KNOTPORT_STOP_PRESENTATION } from '../../../agent-session/lifecycle/stopping/agent-session-knotport-stop'
import type { NativeChatMessage, NativeChatTextBlock } from '../../native-chat-types'
import {
  foldNativeChatRestartResume,
  nativeChatRestartResumeEventOf,
  nativeChatRestartResumeState,
  type NativeChatRestartResumeLive
} from './native-chat-restart-resume-fold'

let clock = 0
function row(
  role: NativeChatMessage['role'],
  text: string,
  block: Partial<NativeChatTextBlock> = {}
): NativeChatMessage {
  clock += 1
  return {
    id: `row-${clock}`,
    role,
    source: 'transcript',
    timestamp: clock,
    blocks: [{ type: 'text', text, ...block }]
  }
}
const stop = (turnItemId = 'turn-1') =>
  row('system', 'Knotport restarted for an update.', {
    tone: 'error',
    presentation: AGENT_SESSION_KNOTPORT_STOP_PRESENTATION,
    knotportStop: { cause: 'update', turnItemId }
  })
const instruction = () => row('user', AGENT_SESSION_RESTART_CONTINUATION_MESSAGE)
const note = (
  text = AGENT_SESSION_RESTART_CONTINUATION_NOTE,
  block?: Partial<NativeChatTextBlock>
) =>
  row('system', text, { presentation: AGENT_SESSION_RESTART_CONTINUATION_PRESENTATION, ...block })
const IDLE: NativeChatRestartResumeLive = {
  resuming: false,
  working: false,
  askedTurnItemId: null,
  failedTurnItemId: null
}

function only(rows: NativeChatMessage[]) {
  const { events, absorbed } = foldNativeChatRestartResume(rows)
  expect(events.size).toBe(1)
  for (const [index, event] of events) {
    return { index, event, absorbed: [...absorbed] }
  }
  throw new Error('No event')
}

describe('foldNativeChatRestartResume', () => {
  it('folds the stop, the instruction and the note into the stop row', () => {
    const { index, event, absorbed } = only([
      row('user', 'Check the release'),
      row('assistant', 'Checking'),
      stop(),
      instruction(),
      row('assistant', 'Picking up where I left off'),
      note()
    ])
    expect(index).toBe(2)
    expect(absorbed).toEqual([5, 3])
    expect(event).toMatchObject({
      cause: 'update',
      turnItemId: 'turn-1',
      result: 'continued',
      automatic: true,
      latest: true
    })
    expect(nativeChatRestartResumeState(event, IDLE)).toBe('resumed')
  })

  it('folds a legacy note that has only its text', () => {
    const { event, absorbed } = only([
      stop(),
      row('system', AGENT_SESSION_RESTART_CONTINUATION_NOTE)
    ])
    expect(absorbed).toEqual([1])
    expect(event).toMatchObject({ result: 'continued', automatic: true })
  })

  it('knows a continuation a person asked for', () => {
    const { event } = only([
      stop(),
      note(undefined, { presentation: AGENT_SESSION_RESTART_CONTINUATION_REQUESTED_PRESENTATION })
    ])
    expect(event.automatic).toBe(false)
  })

  it.each([
    [AGENT_SESSION_RESTART_CONTINUATION_REFUSED_NOTE, 'failed'],
    [AGENT_SESSION_RESTART_NOT_CONNECTED_NOTE, 'failed'],
    [AGENT_SESSION_RESTART_CONTINUATION_UNCONFIRMED_NOTE, 'unconfirmed']
  ])('keeps the instruction beside a continuation that did not work: %s', (text, state) => {
    const { event, absorbed } = only([stop(), instruction(), row('system', text)])
    expect(absorbed).toEqual([2])
    expect(nativeChatRestartResumeState(event, IDLE)).toBe(state)
  })

  it('takes the newest note: a retry that worked settles the event', () => {
    const { event, absorbed } = only([
      stop(),
      note(AGENT_SESSION_RESTART_CONTINUATION_REFUSED_NOTE, { tone: 'error' }),
      instruction(),
      note()
    ])
    expect(event.result).toBe('continued')
    expect(absorbed).toEqual([1, 3, 2])
  })

  it('reads a reworded note from a newer host by its tone', () => {
    expect(only([stop(), note('Reworded', { tone: 'error' })]).event.result).toBe('refused')
    expect(only([stop(), note('Reworded', { tone: 'warning' })]).event.result).toBe('unconfirmed')
    expect(only([stop(), note('Reworded')]).event.result).toBe('continued')
  })

  it('draws a note with no stop as its own event', () => {
    const { index, event, absorbed } = only([row('user', 'Hi'), note()])
    expect(index).toBe(1)
    expect(absorbed).toEqual([])
    expect(event).toMatchObject({ cause: null, turnItemId: null, result: 'continued' })
  })

  it('leaves an earlier stop paused once the person sent something else', () => {
    const rows = [
      stop('turn-1'),
      row('user', 'Never mind'),
      row('assistant', 'Sure'),
      stop('turn-2')
    ]
    const { events, absorbed } = foldNativeChatRestartResume(rows)
    expect(absorbed.size).toBe(0)
    const live = { ...IDLE, resuming: true, working: true }
    expect(nativeChatRestartResumeState(events.get(0)!, live)).toBe('paused')
    expect(nativeChatRestartResumeState(events.get(3)!, live)).toBe('resuming')
  })

  it('pairs a late note with its stop past the person’s next message', () => {
    const { event, absorbed } = only([stop(), instruction(), row('user', 'Also tag it'), note()])
    expect(event).toMatchObject({ result: 'continued', latest: false })
    expect(absorbed).toEqual([3, 1])
  })

  it('never puts an event on a row the surface hides', () => {
    const rows = [stop(), note()]
    const { events } = foldNativeChatRestartResume(rows, (index) => index !== 0)
    expect([...events.keys()]).toEqual([1])
  })

  it('leaves a transcript with no restart alone', () => {
    const fold = foldNativeChatRestartResume([row('user', 'Hi'), row('assistant', 'Hello')])
    expect(fold.events.size + fold.absorbed.size).toBe(0)
  })
})

describe('nativeChatRestartResumeState with no note yet', () => {
  const state = (rows: NativeChatMessage[], live: Partial<NativeChatRestartResumeLive> = {}) =>
    nativeChatRestartResumeState(only(rows).event, { ...IDLE, ...live })

  it('reads a lone stop as paused, and as resuming while its host or this client asks', () => {
    expect(state([stop()])).toBe('paused')
    expect(state([stop()], { resuming: true })).toBe('resuming')
    expect(state([stop()], { askedTurnItemId: 'turn-1' })).toBe('resuming')
    expect(state([stop()], { askedTurnItemId: 'other' })).toBe('paused')
  })

  it('reads a Continue the host did not take as failed', () => {
    expect(state([stop()], { failedTurnItemId: 'turn-1' })).toBe('failed')
  })

  it('follows the instruction: working is resuming, an answer is resumed', () => {
    expect(state([stop(), instruction()], { working: true })).toBe('resuming')
    expect(state([stop(), instruction(), row('assistant', 'Back to it')], { working: true })).toBe(
      'resumed'
    )
  })

  it('reads a retry in flight as resuming over the earlier failure', () => {
    const rows = [stop(), note(AGENT_SESSION_RESTART_CONTINUATION_REFUSED_NOTE)]
    expect(state(rows)).toBe('failed')
    expect(state(rows, { resuming: true })).toBe('resuming')
  })
})

it('is null for a row about no restart', () => {
  expect(nativeChatRestartResumeEventOf({ type: 'text', text: 'Hello', tone: 'notice' })).toBeNull()
})
