import { expect, it, vi } from 'vitest'
import type { BotChatTreeWorker } from '../../../../src/shared/bots/bot-chat-tree'
import type { ExecutionHostId } from '../../../../src/shared/execution-host/execution-host'
import { MOBILE_DESKTOP_RELAY_RUNTIME_CAPABILITY } from '../../../../src/shared/remote-runtime/relay/mobile-desktop-relay-contract'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { openBotItemWorker } from './bot-item-worker-open'

const RELAY = [MOBILE_DESKTOP_RELAY_RUNTIME_CAPABILITY]
/** Two paired servers have a workspace of this id; the record says neither which one nor its own. */
const WORKER: BotChatTreeWorker = {
  key: 'worker',
  title: 'Read logs',
  state: 'running',
  startedAt: 1,
  worktreeId: 'shared',
  paneKey: 'tab:stale',
  dispatchId: 'one',
  host: 'remote'
}

/** What each host answers a Dispatch lookup with, the bot's own under `bot`; a server's terminal opens. */
function clientOf(answers: Record<string, object>): RpcClient {
  const results: Record<string, object> = {
    'terminal.focus': { focus: { worktreeId: 'shared' } },
    'session.tabs.list': {
      tabs: [{ type: 'terminal', id: 'tab', terminal: 'handle', leafId: 'leaf' }]
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: opening a worker only sends requests and reads the connection
  return {
    getState: () => 'connected',
    onStateChange: () => () => {},
    sendRequest: async (
      method: string,
      _params: unknown,
      options?: { envelope?: { executionHost?: string } }
    ) => {
      const host = options?.envelope?.executionHost ?? 'bot'
      const result = method === 'orchestration.partyOpen' ? answers[host] : results[method]
      // Only the server its Dispatch is on has the terminal.
      return result && (method === 'orchestration.partyOpen' || host === 'runtime:lab')
        ? { id: '1', ok: true, result }
        : { id: '1', ok: false, error: { code: 'terminal_not_found', message: 'none' } }
    }
  } as unknown as RpcClient
}

async function press(
  answers: Record<string, object>,
  from: { botHostId?: ExecutionHostId; hostCapabilities?: readonly string[]; hostId?: string } = {}
) {
  const open = vi.fn()
  const showToast = vi.fn()
  openBotItemWorker(from.hostId ? { ...WORKER, hostId: from.hostId } : WORKER, {
    client: clientOf(answers),
    botHostId: from.botHostId,
    hostCapabilities: from.hostCapabilities ?? RELAY,
    loaded: [],
    open,
    current: () => true,
    showToast
  })
  await vi.waitFor(() => expect(open.mock.calls.length + showToast.mock.calls.length).toBe(1))
  return { opened: open.mock.calls[0]?.[0], said: showToast.mock.calls[0]?.[0] }
}

const TERMINAL = { kind: 'terminal', handle: 'handle' }
const AT_LAB = { hostId: 'runtime:lab', worktreeId: 'shared', paneKey: 'tab:leaf' }

it.each([
  ['says which server it started it on', { location: { ...TERMINAL, environmentId: 'lab' } }],
  ['leaves the place to that server', { location: null, pairedServer: 'lab' }]
])("opens on the server its Dispatch is on when the bot's computer %s", async (_, bot) => {
  const { opened, said } = await press({ bot, 'runtime:lab': { location: TERMINAL } })
  expect(opened).toMatchObject(AT_LAB)
  expect(said).toBeUndefined()
})

it.each([
  ['no host finds its Dispatch', { bot: { location: null } }, {}],
  ['its terminal is not on the host that answered', { bot: { location: TERMINAL } }, {}],
  [
    'the server passes it on again',
    {
      bot: { location: null, pairedServer: 'lab' },
      'runtime:lab': { location: { ...TERMINAL, environmentId: 'den' } }
    },
    {}
  ],
  [
    'the desktop cannot relay to that server',
    { bot: { location: null, pairedServer: 'lab' }, 'runtime:lab': { location: TERMINAL } },
    { hostCapabilities: [] }
  ],
  [
    "it is on a pairing of the bot's own server",
    { bot: { location: null, pairedServer: 'lab' }, 'runtime:lab': { location: TERMINAL } },
    { botHostId: 'runtime:hub' as const, hostId: 'runtime:lab' }
  ]
])('opens nothing and says so when %s', async (_, answers, from) => {
  const { opened, said } = await press(answers, from)
  expect(opened).toBeUndefined()
  expect(said).toEqual(expect.any(String))
})
