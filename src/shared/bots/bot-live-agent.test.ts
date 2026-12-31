import { expect, it } from 'vitest'
import { AGENT_STATUS_STALE_AFTER_MS } from '../agent-status/contracts/agent-status-freshness'
import { isBotAgentAtWork } from './bot-live-agent'

const NOW = 10 * AGENT_STATUS_STALE_AFTER_MS
const quiet = NOW - AGENT_STATUS_STALE_AFTER_MS - 1

it.each([
  ['works', { state: 'working', updatedAt: NOW }, false, true],
  ['waits for approval', { state: 'waiting', updatedAt: NOW }, false, true],
  ['is done', { state: 'done', updatedAt: NOW }, true, false],
  ['went quiet at work', { state: 'working', updatedAt: quiet }, true, false],
  ['still waits in a live terminal', { state: 'blocked', updatedAt: quiet }, true, true],
  ['waited in a terminal now gone', { state: 'blocked', updatedAt: quiet }, false, false],
  [
    'waited before a restart',
    { state: 'waiting', updatedAt: NOW, restoredUnconfirmed: true },
    true,
    false
  ]
] as const)('tells an agent that %s', (_, agent, hasLiveTerminal, expected) => {
  expect(isBotAgentAtWork(agent, NOW, hasLiveTerminal)).toBe(expected)
})
