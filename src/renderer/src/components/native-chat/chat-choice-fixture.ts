import type { StructuredAgentSessionSendMutation } from '../../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import type { AgentSessionQueuedMessage } from '../../../../shared/agent-session/requests/agent-session-queued-message-wire'
import { createCompatibleRuntimeStatusResponse } from '@/runtime/rpc/testing/runtime-compatibility-test-fixture'
import type { AgentJournalRenderItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { connectorOfferBody } from '../../../../shared/bots/bot-connector-offer'

export function chatChoiceFixture(
  items: AgentJournalRenderItem[],
  botId: string,
  sessionId: string,
  epoch: string
) {
  const params = new URLSearchParams(location.search)
  const listeners = new Set<(response: unknown) => void>()
  const last = items.at(-1)!
  const pending = {
    state: 'pending' as const,
    selectedOptionId: null,
    resolvedBy: null,
    resolvedAt: null
  }
  const options = (...labels: string[]) => labels.map((label) => ({ id: label, label }))
  if (params.has('choice')) {
    items.slice(-12, -1).forEach((row, index) => {
      row.body = {
        kind: 'message',
        role: index % 2 ? 'assistant' : 'user',
        blocks: [
          {
            type: 'text',
            text: [
              'Which checks are still pending?',
              'The desktop suite passed. Mobile smoke tests are running on the release build.',
              'Please compare the two rollout windows.',
              '**Thursday** gives us a full day to monitor. Friday would put the first review over the weekend.',
              'What is the rollback plan?',
              'The last stable build is ready. We can restore it in under five minutes.',
              'Can we start with a smaller group?',
              'Yes. I recommend a **10% pilot** before opening the release to everyone.',
              'Who will monitor the rollout?',
              'The release team will watch crash reports and sign-in failures for the first hour.',
              'Let’s choose the release settings.'
            ][index]!
          }
        ]
      }
    })
    last.body = params.has('approval')
      ? {
          kind: 'approval',
          title: 'Run the release checks?',
          toolName: 'Bash',
          detail: 'pnpm test --filter release',
          options: [
            { id: 'yes', label: 'Allow', intent: 'allow_once' },
            { id: 'always', label: 'Allow always', intent: 'allow_always' },
            { id: 'no', label: 'Deny', intent: 'reject_once' }
          ],
          resolution: pending
        }
      : {
          kind: 'question',
          question: 'Release settings',
          options: [],
          resolution: pending,
          questions: [
            {
              id: 'q1',
              header: 'Schedule',
              question: 'When should the rollout begin?',
              options: options(
                'Thursday morning',
                'Thursday afternoon',
                'Friday morning',
                'Next week'
              ),
              multiSelect: false,
              ...(!params.has('skip') ? { freeTextQuestionId: 'q1' } : { skippable: true })
            },
            {
              id: 'q2',
              header: 'Platforms',
              question: 'Which platforms should join the pilot?',
              options: options('Desktop', 'Mobile'),
              multiSelect: true,
              freeTextQuestionId: 'q2',
              freeTextInput: { multiline: true }
            },
            {
              id: 'q3',
              header: 'Audience',
              question: 'How large should the pilot be?',
              options: options('10% of accounts', '25% of accounts'),
              multiSelect: false,
              freeTextQuestionId: 'q3'
            }
          ]
        }
  }
  if (params.has('offer')) {
    items.at(-2)!.body = connectorOfferBody({ source: 'linear', botId }, 'Release coordinator')
  }
  const resolution = {
    ...pending,
    state: 'resolved' as const,
    resolvedAt: Date.now(),
    resolvedBy: 'fixture'
  }
  let sequence = items.length
  const queuedMessages: AgentSessionQueuedMessage[] = []
  const result = {
    ok: true,
    replayed: false,
    fence: 1,
    cursor: { epoch, sequence: items.length + 1 },
    value: { itemId: last.itemId, revision: 2, resolution }
  }
  return {
    comment: ({
      body,
      delivery,
      envelope,
      steerIntoTurnItemId
    }: StructuredAgentSessionSendMutation) => {
      if (delivery !== 'queue-if-active' || steerIntoTurnItemId) {
        throw new Error('A pending question must keep the comment in the host queue.')
      }
      const clientMessageId = envelope.clientOperationId
      const queued = {
        messageId: clientMessageId,
        position: queuedMessages.length,
        state: 'waiting' as const
      }
      queuedMessages.push({ ...queued, body, waitsForAgent: true })
      const cursor = { epoch, sequence: ++sequence }
      const event = {
        type: 'batch',
        sessionId,
        hostNow: Date.now(),
        fence: 1,
        queuedMessages: [...queuedMessages],
        batch: { cursor, items: [], removedItemIds: [], submissions: [] }
      }
      for (const receive of listeners) {
        receive({ id: 'fixture', ok: true, result: event, _meta: { runtimeId: 'fixture' } })
      }
      return {
        ok: true,
        result: { ok: true, replayed: false, fence: 1, cursor, value: { clientMessageId, queued } }
      }
    },
    listen: (receive: (message: unknown) => void) => {
      listeners.add(receive)
      return () => listeners.delete(receive)
    },
    record: ({ method }: { method: string }) => {
      if (!method.startsWith('agentSession.respondTo') && method !== 'agentSession.cancel') {
        return
      }

      const event = {
        type: 'batch',
        sessionId,
        hostNow: Date.now(),
        fence: 1,
        batch: {
          cursor: { epoch, sequence: ++sequence },
          items: [],
          removedItemIds: [last.itemId],
          submissions: []
        }
      }
      for (const receive of listeners) {
        receive({ id: 'fixture', ok: true, result: event, _meta: { runtimeId: 'fixture' } })
      }
    },
    results: {
      'status.get': createCompatibleRuntimeStatusResponse('fixture').result,
      'agentSession.respondToApproval': result,
      'agentSession.respondToQuestion': result,
      'agentSession.cancel': result
    }
  }
}
