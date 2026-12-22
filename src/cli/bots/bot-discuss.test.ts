import { afterEach, expect, it, vi } from 'vitest'
import { KNOTPORT_AGENT_SESSION_ID_ENV } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { BOT_DISCUSS_HANDLERS } from './bot-discuss'

const SESSION = 'bot-group-member-1'
const DELEGATION = {
  id: '0193a700-1111-7000-8000-000000000001',
  toBotId: 'bot_peer',
  subject: 'Export format',
  discussion: { maxTurns: 8 }
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

it('sends the flags of `knotport bot discuss` with the calling chat', async () => {
  vi.stubEnv(KNOTPORT_AGENT_SESSION_ID_ENV, SESSION)
  const call = vi.fn(async () => ({ result: { delegation: DELEGATION } }))
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the command reads only these members.
  await BOT_DISCUSS_HANDLERS['bot discuss']!({
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the command reads only these members.
    client: { call } as never,
    cwd: process.cwd(),
    json: false,
    flags: new Map<string, string | boolean | string[]>([
      ['to', 'Peer Bot'],
      ['topic', 'Export format'],
      ['brief', 'Private'],
      ['max-turns', '8']
    ])
  } as never)
  expect(call).toHaveBeenCalledWith(
    'bots.discuss',
    expect.objectContaining({
      callerSessionId: SESSION,
      toBotId: 'Peer Bot',
      topic: 'Export format',
      brief: 'Private',
      maxTurns: 8
    })
  )
  expect(log).toHaveBeenCalledWith(expect.stringContaining('at most 8 turns'))
})
