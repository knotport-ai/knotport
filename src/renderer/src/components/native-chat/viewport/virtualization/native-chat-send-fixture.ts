import { emitBotsChangedWindowEvent } from '@/lib/bots-changed-window-event'
import type {
  AgentSessionHistoryPage,
  AgentSessionSubscribeEvent
} from '../../../../../../shared/agent-session/agent-session-wire'
import type {
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../../../../../../shared/agent-session/journal/agent-session-journal-types'
import { agentJournalSubmissionKey } from '../../../../../../shared/agent-session/journal/agent-session-journal-item-key'
import type { StructuredAgentSessionSendMutation } from '../../../../../../shared/agent-session/requests/structured-agent-session-send-mutation'

const task = { uid: 'delivery', number: 88, title: 'Release notes', status: 'done' as const }
const question = 'Accept this delivery?'
export const sendDecision = {
  item: {
    ...task,
    version: 2,
    links: [],
    owner: { botId: 'bot-cos', name: 'Atlas' },
    chat: { id: 'chat-cos', kind: 'home' }
  },
  events: [
    {
      id: 'answer',
      kind: 'commented',
      actor: { kind: 'owner' },
      data: { answers: 'ask', text: 'Accept' }
    }
  ]
}
const report = `| Package | Release check |
| --- | --- |
| Editor | Shortcuts verified |
| Search | Index rebuilt |
| Sync | Offline changes merged |
| Notifications | Delivery verified |
| Export | Archive validated |

[Release checklist](item:84)

Three changes are ready for review.

- [Editor](item:85) supports multi-line selections.
- [Search](item:86) restores the previous query.
- [Export](item:87) preserves the folder layout.

All three packages passed. See [checks.md](/project/checks.md) for details.`

export function appendSendHistory(items: AgentJournalRenderItem[], now: number) {
  items.splice(-3)
  function append(body: AgentJournalRenderItem['body'], turn?: string) {
    const sequence = items.length + 1
    items.push({
      sequence,
      itemId: `item-${sequence}`,
      revision: 1,
      observedAt: now - 1000,
      body,
      turnScope: turn ? { kind: 'turn', turnItemId: turn } : { kind: 'thread' }
    })
  }
  function peer(name: string, text: string) {
    append({
      kind: 'message',
      role: 'user',
      blocks: [{ type: 'text', text }],
      from: {
        kind: 'agent',
        senders: [
          {
            name,
            relation: 'worker',
            party: { address: name, terminalHandle: name, knotportSessionId: null }
          }
        ],
        orchestration: { message: 'mail-notice', mailbox: 'team', dispatchId: null, messages: [] }
      }
    })
  }
  items.at(-1)!.body = {
    kind: 'message',
    role: 'assistant',
    blocks: [{ type: 'text', text: report }]
  }
  peer('Studio', 'Re: Release checklist and package updates')
  const turn = `item-${items.length + 1}`
  append({
    kind: 'turn',
    turnId: 'review',
    startedAt: now - 104000,
    state: 'completed',
    outcome: 'success',
    completedAt: now - 2000,
    durationMs: 102000
  })
  append(
    { kind: 'tool-call', name: 'read_file', input: { path: 'release.md' }, state: 'completed' },
    turn
  )
  append(
    {
      kind: 'message',
      role: 'assistant',
      blocks: [
        {
          type: 'text',
          text: 'I reviewed the [release notes](item:88) and confirmed the new shortcuts are documented.'
        }
      ]
    },
    turn
  )
  peer('Design', 'Re: Updated screenshots')
  peer('Design', 'Re: Final release checklist')
  append({
    kind: 'bot-item-note',
    by: 'bot',
    noteId: 'delivery',
    entries: [
      { ...task, event: 'commented', text: question, question: { id: 'ask', text: question } },
      { ...task, event: 'status', from: 'working', to: 'needs_you' }
    ]
  })
}

export function fixtureSend(page: AgentSessionHistoryPage) {
  const { epoch, sessionId } = page
  let sequence = page.items.length
  const runtime = window.api.runtime
  let emit: (event: AgentSessionSubscribeEvent) => void
  const batch = (items: AgentJournalRenderItem[], submissions: AgentJournalSubmission[] = []) => {
    const cursor = { epoch, sequence: ++sequence }
    emit({
      type: 'batch',
      sessionId,
      working: true,
      batch: { cursor, items, submissions, removedItemIds: [] }
    })
    return cursor
  }
  Reflect.set(window.api, 'runtime', {
    ...runtime,
    call: async (request: { method: string; params: StructuredAgentSessionSendMutation }) => {
      if (request.method === 'bots.items.owner.resolveLinks') {
        await new Promise((resolve) => setTimeout(resolve, 180))
        const links = Object.fromEntries(
          [84, 85, 86, 87, 88].map((number) => [
            number,
            {
              ...task,
              number,
              uid: number === 88 ? task.uid : `task-${number}`,
              ownerBotId: 'bot-cos',
              ownerBotName: 'Atlas'
            }
          ])
        )
        return { id: 'fixture', ok: true, result: { links } }
      }
      if (request.method !== 'agentSession.send') {
        return runtime.call(request)
      }
      const { body, envelope } = request.params
      const clientMessageId = envelope.clientOperationId
      const now = Date.now()
      const prompt: AgentJournalRenderItem = {
        itemId: agentJournalSubmissionKey(clientMessageId),
        sequence: sequence + 1,
        revision: 0,
        observedAt: now,
        turnScope: { kind: 'thread' },
        body
      }
      const submission: AgentJournalSubmission = {
        clientMessageId,
        fence: 1,
        payloadFingerprint: envelope.payloadFingerprint,
        dispatchState: 'pending',
        providerItemId: null,
        reason: null,
        submittedAt: now,
        resolvedAt: null,
        submittedSequence: sequence + 1
      }
      for (const delay of [700, 1700, 2700]) {
        setTimeout(
          () => emitBotsChangedWindowEvent('local', { kinds: ['items'], botIds: ['bot-cos'] }),
          delay
        )
      }
      const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
      await wait(350)
      batch([prompt], [submission])
      await wait(500)
      batch(
        [structuredClone(prompt)],
        [{ ...submission, handoverRecorded: true, handedOverAt: Date.now() }]
      )
      await wait(500)
      const accepted = {
        ...submission,
        dispatchState: 'accepted' as const,
        resolvedAt: Date.now(),
        providerItemId: 'provider-prompt'
      }
      const cursor = batch([structuredClone(prompt)], [accepted])
      setTimeout(
        () =>
          batch([
            {
              itemId: 'reply-turn',
              sequence: sequence + 1,
              revision: 1,
              observedAt: now,
              body: { kind: 'turn', turnId: 'reply', startedAt: now, state: 'running' }
            }
          ]),
        500
      )
      setTimeout(() => {
        const first = sequence + 1
        const reply = 'The release is ready for review.'
        for (let i = 1; i <= reply.length; i++) {
          setTimeout(
            () =>
              batch([
                {
                  itemId: 'reply',
                  sequence: first,
                  revision: i,
                  observedAt: now,
                  turnScope: { kind: 'turn', turnItemId: 'reply-turn' },
                  body: {
                    kind: 'message',
                    role: 'assistant',
                    blocks: [{ type: 'text', text: reply.slice(0, i) }]
                  }
                }
              ]),
            i * 45
          )
        }
      }, 2400)
      return {
        id: 'fixture',
        ok: true,
        result: { ok: true, value: { submission: accepted }, cursor }
      }
    }
  })
  return (receive: typeof emit) => {
    emit = receive
    emit({ type: 'snapshot', sessionId, page, fence: 1, hostNow: page.hostNow })
    return () => {}
  }
}
