// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi, type Mock } from 'vitest'
import type * as BotHosts from '@/lib/bot-hosts'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import type {
  NativeChatBlock,
  NativeChatMessage
} from '../../../../shared/native-chat/native-chat-types'
import BotRunTrace from './BotRunTrace'
import { botRunTraceSteps } from './bot-run-trace-steps'

const mocks = vi.hoisted((): { rpc: Mock; controller: Record<string, unknown> } => ({
  rpc: vi.fn(),
  controller: {}
}))
vi.mock('@/lib/bot-hosts', async (importOriginal) => ({
  ...(await importOriginal<typeof BotHosts>()),
  callBotRpc: mocks.rpc
}))
vi.mock('../native-chat/session/structured/use-structured-agent-session', () => ({
  useStructuredAgentSession: () => mocks.controller
}))

const message = (
  id: string,
  role: NativeChatMessage['role'],
  ...blocks: NativeChatBlock[]
): NativeChatMessage => ({ id, role, blocks, timestamp: 1, source: 'transcript' })
const bash = (callId: string, command: string, state: 'running' | 'completed') =>
  ({ type: 'tool-call', name: 'Bash', input: { command }, callId, state }) as const

const RUN = [
  message('old', 'user', { type: 'text', text: 'Earlier request' }),
  message('old-answer', 'assistant', { type: 'text', text: 'Earlier answer' }),
  message('ask', 'user', { type: 'text', text: '<turn_scenario>private</turn_scenario>' }),
  message('say', 'assistant', { type: 'text', text: '**Reading** the orders first.' }),
  message(
    'read',
    'assistant',
    { type: 'tool-call', name: 'Read', input: { file_path: '/a/README.md' }, callId: 'r' },
    { type: 'tool-result', output: 'Whole file text', callId: 'r' }
  ),
  message('count', 'assistant', bash('c', 'wc -l orders.csv', 'completed'), {
    type: 'tool-result',
    output: 'one\ntwo\nthree\nfour\n\u001b[1m141 orders.csv\u001b[0m\n',
    callId: 'c'
  }),
  message('run', 'assistant', bash('p', 'python3 margins.py', 'running'))
]
const bot = makeTestBot({ id: 'mine', name: 'Analyst', hostId: 'local' })

beforeEach(() => {
  mocks.controller = { messages: RUN, status: 'ready' }
  mocks.rpc.mockResolvedValue({ session: { sessionId: 'hidden', agent: 'claude' } })
})
afterEach(cleanup)

it('lists this run’s own steps in order, with the end of what a command printed', () => {
  const steps = botRunTraceSteps(RUN)
  expect(steps.map((step) => (step.kind === 'tool' ? [step.state, step.verb] : step.text))).toEqual(
    ['Reading the orders first.', ['done', 'read'], ['done', 'ran'], ['running', 'running']]
  )
  expect(steps.map((step) => (step.kind === 'tool' ? step.output : null))).toEqual([
    null,
    null,
    'two\nthree\nfour\n141 orders.csv',
    null
  ])
})

it('says why a step failed', () => {
  const [step] = botRunTraceSteps([
    message(
      'edit',
      'assistant',
      { type: 'tool-call', name: 'Edit', input: { file_path: '/a.md' }, callId: 'e' },
      { type: 'tool-result', output: 'File not found', isError: true, callId: 'e' }
    )
  ])
  expect(step).toMatchObject({ state: 'failed', verb: 'triedEdit', output: 'File not found' })
})

it('shows the steps read-only, never the prompt, with no dialog around them', async () => {
  render(<BotRunTrace bot={bot} runId="run-1" />)
  expect(await screen.findByText('python3 margins.py')).toBeTruthy()
  expect(mocks.rpc).toHaveBeenCalledWith({ hostId: 'local' }, 'bots.items.owner.sharedSession', {
    botId: 'mine',
    runId: 'run-1'
  })
  expect(screen.getByText('Only visible to you · Read-only')).toBeTruthy()
  expect(screen.getByText('Live stream')).toBeTruthy()
  expect(screen.queryByText(/turn_scenario|Earlier/)).toBeNull()
  for (const role of ['dialog', 'textbox', 'button']) {
    expect(screen.queryByRole(role)).toBeNull()
  }
})
