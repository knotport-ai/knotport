import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AGENT_STATUS_STALE_AFTER_MS } from '../../../shared/agent-status/contracts/agent-status-freshness'
import type { AgentStatusIpcPayload } from '../../../shared/agent-status/contracts/agent-status-ipc-payload'
import { structuredAgentSessionTabId } from '../../../shared/agent-session/view/structured-agent-session-projection'

type LiveWork = {
  ptyIds: string[]
  idlePtyIds: string[]
  sshTargets: string[]
  closingSsh: boolean
  stoppedChats: string[]
  startingChats: string[]
  registeredBotRuns: string[]
}
const live = vi.hoisted((): LiveWork => ({
  ptyIds: [],
  idlePtyIds: [],
  sshTargets: [],
  closingSsh: false,
  stoppedChats: [],
  startingChats: [],
  registeredBotRuns: []
}))
vi.mock('../../ipc/pty/provider/kill-all', () => ({
  hasInProcessTerminalSessions: () => live.ptyIds.length > 0,
  busyInProcessTerminalPtyIds: () => live.ptyIds.filter((id) => !live.idlePtyIds.includes(id))
}))
vi.mock('../../ssh/plain-ssh-terminal/plain-ssh-terminal-sessions', () => ({
  hasPlainSshTerminalSessions: () => live.closingSsh || live.sshTargets.length > 0,
  plainSshTerminalTargetIds: () => live.sshTargets
}))
vi.mock('../../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => ({
    deps: {
      isInternalBotSession: (sessionId: string) => live.registeredBotRuns.includes(sessionId)
    },
    reads: {
      agentsStoppedByQuit: () => live.stoppedChats.map((sessionId) => ({ sessionId })),
      agentStarting: (sessionId: string) => live.startingChats.includes(sessionId)
    }
  })
}))

import { readPublicRestartBlockers } from './automatic-install-blocking-work'
import { registerWorkerStartWait } from '../../runtime/rpc/methods/orchestration/worker/start/readiness/worker-start-waits'

const NOW = 1_800_000_000_000
const NOTHING = { inProcessTerminals: 0, sshTerminals: 0, workingChats: 0, startingWorkers: 0 }

function chatStatus(
  sessionId: string,
  overrides: Partial<AgentStatusIpcPayload>
): AgentStatusIpcPayload {
  return {
    state: 'working',
    prompt: '',
    paneKey: sessionId,
    tabId: structuredAgentSessionTabId(sessionId),
    connectionId: null,
    receivedAt: NOW,
    stateStartedAt: NOW,
    structuredHost: 'owned',
    ...overrides
  }
}

describe('readPublicRestartBlockers', () => {
  beforeEach(() => {
    Object.assign(live, {
      ptyIds: [],
      idlePtyIds: [],
      sshTargets: [],
      closingSsh: false,
      stoppedChats: [],
      startingChats: [],
      registeredBotRuns: []
    })
  })

  it('ignores working agents the terminal daemon keeps', () => {
    const terminalAgent = chatStatus('terminal', { tabId: 'tab-1', structuredHost: undefined })
    expect(readPublicRestartBlockers([chatStatus('kept', {}), terminalAgent], NOW)).toEqual(NOTHING)
  })

  it('counts terminals that end with the app', () => {
    live.ptyIds = ['pty-1', 'pty-2']
    live.sshTargets = ['host']
    expect(readPublicRestartBlockers([], NOW)).toEqual({
      inProcessTerminals: 2,
      sshTerminals: 1,
      workingChats: 0,
      startingWorkers: 0
    })
    live.sshTargets = []
    live.closingSsh = true
    expect(readPublicRestartBlockers([], NOW).sshTerminals).toBe(1)
  })

  it('counts a worker until it is ready', () => {
    const lifetime = new AbortController()
    registerWorkerStartWait('dispatch-1', () => new Promise(() => {}), lifetime.signal)
    expect(readPublicRestartBlockers([], NOW)).toEqual({ ...NOTHING, startingWorkers: 1 })
    lifetime.abort()
    expect(readPublicRestartBlockers([], NOW)).toEqual(NOTHING)
  })

  it('counts only terminals running a command, not shells idle at their prompt', () => {
    live.ptyIds = ['idle-shell', 'running-build', 'opening']
    live.idlePtyIds = ['idle-shell']
    expect(readPublicRestartBlockers([], NOW).inProcessTerminals).toBe(2)
    live.idlePtyIds = [...live.ptyIds]
    expect(readPublicRestartBlockers([], NOW)).toEqual(NOTHING)
  })

  it.each([
    ['a working chat', { state: 'working' }, 1],
    ['a finished chat', { state: 'done' }, 0],
    ['a chat waiting for an answer', { state: 'waiting' }, 0],
    ['a chat blocked on a permission', { state: 'blocked' }, 0],
    [
      'a finished chat whose subagent still works',
      { state: 'done', subagents: [{ id: 'helper', state: 'working', startedAt: NOW }] },
      1
    ],
    [
      'a record nothing has confirmed for 30 minutes',
      { structuredHost: 'held', receivedAt: NOW - AGENT_STATUS_STALE_AFTER_MS - 1 },
      0
    ],
    [
      'a long turn the app still runs',
      { structuredHost: 'owned', receivedAt: NOW - AGENT_STATUS_STALE_AFTER_MS - 1 },
      1
    ]
  ] satisfies [string, Partial<AgentStatusIpcPayload>, number][])(
    'weighs %s that a restart stops',
    (_name, status, workingChats) => {
      live.stoppedChats = ['chat']
      expect(readPublicRestartBlockers([chatStatus('chat', status)], NOW)).toEqual({
        ...NOTHING,
        workingChats
      })
    }
  )

  it('waits for a chat that is starting or has no status yet', () => {
    live.stoppedChats = ['new', 'reopening']
    live.startingChats = ['reopening']
    const finished = chatStatus('reopening', { state: 'done' })
    expect(readPublicRestartBlockers([finished], NOW).workingChats).toBe(2)
  })

  it("never waits on a bot's background runs, which publish no status", () => {
    live.stoppedChats = [
      'quadrant-scan-1',
      'bot-look-around-2',
      'bot-dream-3',
      'tidy-up-4',
      'user-chat'
    ]
    live.registeredBotRuns = ['tidy-up-4']
    live.startingChats = ['bot-look-around-2']
    expect(readPublicRestartBlockers([], NOW).workingChats).toBe(1)
  })

  it('still weighs a status row a bot run does publish', () => {
    live.stoppedChats = ['bot-look-around-2']
    const row = chatStatus('bot-look-around-2', {})
    expect(readPublicRestartBlockers([row], NOW).workingChats).toBe(1)
  })
})
