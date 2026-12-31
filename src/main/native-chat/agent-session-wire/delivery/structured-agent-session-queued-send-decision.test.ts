import { expect, it, vi } from 'vitest'
import { decideQueuedSend } from './structured-agent-session-queued-send-decision'

// Another member's words reach a group member's chat, so its bot takes no message from it mid-turn,
// whoever answers for the bot.
it.each([
  ['bot-group-member-helper-1', false],
  ['direct-chat', true]
])('in %s, goes on to ask what the running turn takes: %s', async (sessionId, asks) => {
  const readStopping = vi.fn(async () => true)
  const item = { itemId: 'turn-1' }
  const running = { turnId: 'turn-1', item }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the decision reads only these fields before a stopping agent refuses the message.
  const [context, chat, press] = [
    { readStopping, sessions: new Map([[sessionId, { child: {} }]]), deps: { adapter: {} } },
    { sessionId, journal: {} },
    {
      record: {},
      work: {
        working: () => true,
        activeTurn: () => running,
        activeTurnId: () => running.turnId
      },
      card: { messageId: 'queued-1', ownerBotId: 'helper', state: 'waiting', body: {} },
      picksOtherAgent: false,
      owner: { botId: 'helper', verify: () => true }
    }
  ] as unknown as Parameters<typeof decideQueuedSend>
  expect(await decideQueuedSend(context, chat, press)).toEqual({
    kind: 'refused',
    reason: asks
      ? 'Wait for the agent to stop.'
      : 'Only the owner can send this message while the bot works.'
  })
  expect(readStopping).toHaveBeenCalledTimes(asks ? 1 : 0)
})

it.each([
  ['a person', {}],
  ['a bot, whoever presses,', { ownerBotId: 'helper' }]
])('says an idle agent is still closing for a message to %s', async (_case, owned) => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the decision reads only these fields before the closing agent refuses the message.
  const [context, chat, press] = [
    {
      readStopping: async () => false,
      sessions: new Map([['chat', { child: { close: { cause: 'user-stop' } } }]]),
      deps: { adapter: {} }
    },
    { sessionId: 'chat', journal: {} },
    {
      record: {},
      work: { working: () => false, activeTurn: () => null, activeTurnId: () => null },
      card: {
        messageId: 'queued-1',
        state: 'waiting',
        holdReason: 'send_failed',
        body: {},
        ...owned
      },
      picksOtherAgent: false,
      owner: undefined
    }
  ] as unknown as Parameters<typeof decideQueuedSend>
  expect(await decideQueuedSend(context, chat, press)).toEqual({
    kind: 'refused',
    reason: 'Wait for the agent to stop.'
  })
})
