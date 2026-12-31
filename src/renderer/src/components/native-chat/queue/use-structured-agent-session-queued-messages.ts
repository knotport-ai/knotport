import { runWithFinally } from '@/lib/run-with-finally'
import { useStructuredAgentSessionQueuedReorder } from './use-structured-agent-session-queued-reorder'
// Host owns durable queued drafts; this pane routes card/header actions and holds only open-edit typing.

import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useNativeChatViewGuard } from '../pane/ownership/native-chat-view-memory'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { mapSettledWithConcurrency } from '../../../../../shared/concurrency/map-with-concurrency'
import type {
  AgentSessionQueuedMessageDeleteResult,
  AgentSessionQueuedMessagesResumeResult
} from '../../../../../shared/agent-session/requests/agent-session-queued-message-wire'
import type { AgentSessionSendResult } from '../../../../../shared/agent-session/agent-session-wire'
import { useStructuredAgentSessionQueuedEdit } from './editing/use-structured-agent-session-queued-edit'
import {
  headSteerableQueuedMessageCard,
  projectQueuedMessageCards
} from '../../../../../shared/agent-session/view/structured-agent-session-queued-cards'
import { queuedMessageSendAvailability } from '../../../../../shared/agent-session/view/queued-message-send-availability'
import { useStructuredAgentSessionWaitingAgentMail } from './use-structured-agent-session-waiting-agent-mail'
import {
  pendingQueueSendsOnTheirWay,
  sendingQueuedMessageCards
} from './structured-agent-session-sending-queued-cards'
import { createQueueBatchCardSource } from '../../../../../shared/agent-session/view/structured-agent-session-queue-batch'
import { useStructuredAgentSessionQueueBatch } from './use-structured-agent-session-queue-actions'
import type { QueuedMessagesPendingAction } from './structured-queue-controller'
import {
  NO_SENDS,
  CLEAR_DELETE_CONCURRENCY,
  QUEUE_KEY,
  alreadySentNotice,
  NONE_IN_FLIGHT
} from './structured-queue-actions'
import type { StructuredQueueArgs } from './structured-queue-args'

export {
  type StructuredAgentSessionQueuedMessagesController,
  type QueuedMessagesPendingAction
} from './structured-queue-controller'

export function useStructuredAgentSessionQueuedMessages(args: StructuredQueueArgs) {
  const { composerScopeKey, enabled, hasPendingPrompt, mutate, submissions } = args
  const { admit, capturePresentation, isWorking, queuePause } = args
  const queueSource = useMemo(() => createQueueBatchCardSource(), [])
  const queuedMessages = queueSource(args.queuedMessages)
  const queuePaused = queuePause !== null
  const sending = args.sending ?? NO_SENDS

  const allCards = useMemo(
    () => [
      ...(args.handoffs ?? []),
      ...projectQueuedMessageCards(queuedMessages, submissions, {
        // A command card offers no send while the agent works.
        agentWorking: isWorking,
        queuePaused,
        steersInTranscript: true
      }),
      ...sendingQueuedMessageCards(
        pendingQueueSendsOnTheirWay(
          sending,
          (queuedMessages ?? []).map((message) => message.messageId),
          isWorking,
          submissions
        )
      )
    ],
    [args.handoffs, isWorking, sending, queuePaused, queuedMessages, submissions]
  )
  const editing = useStructuredAgentSessionQueuedEdit({
    transport: args.editTransport,
    messages: queuedMessages,
    cards: allCards,
    submissions,
    composerScopeKey,
    promptOpen: hasPendingPrompt
  })
  const editingMessageId = editing.editor?.messageId
  const mail = useStructuredAgentSessionWaitingAgentMail({
    queuedMessages,
    submissions,
    queuePause,
    allCards,
    editingMessageId,
    editCapable: editing.capable,
    transcriptShown: args.transcriptShown
  })
  const { cards, pause } = mail
  const reordered = useStructuredAgentSessionQueuedReorder(
    cards,
    allCards,
    args.editTransport,
    capturePresentation
  )
  // Clear all takes every message the host holds, waiting agent mail included, as it did as cards.
  const heldRef = useRef(allCards)
  useEffect(() => {
    heldRef.current = allCards
  }, [allCards])

  // Kept with the chat tab: a view released mid-request returns still excluding what that request holds.
  // Read synchronously, so same-frame double clicks and chords are refused before disabled state renders.
  const [inFlight, setInFlight, readInFlight] = useNativeChatViewGuard(
    'queue-in-flight',
    NONE_IN_FLIGHT
  )
  const run = useCallback(
    async <T>(
      keys: readonly string[],
      pending: QueuedMessagesPendingAction,
      action: () => Promise<T>
    ): Promise<T | false> => {
      const held = readInFlight()
      if (keys.some((key) => held.has(key))) {
        return false
      }
      setInFlight((current) => new Map([...current, ...keys.map((key) => [key, pending] as const)]))
      return await runWithFinally(action, () => {
        const completed = new Set(keys)
        setInFlight((current) => {
          const next = new Map([...current].filter(([key]) => !completed.has(key)))
          return next.size === 0 ? NONE_IN_FLIGHT : next
        })
      })
    },
    [readInFlight, setInFlight]
  )

  const steer = useCallback(
    async (messageId: string): Promise<void> => {
      const isCurrent = capturePresentation()
      const pressed = heldRef.current.find((card) => card.messageId === messageId)
      const result = await run([messageId], 'send', () =>
        mutate<AgentSessionSendResult>(
          'agentSession.queuedMessageSend',
          'agentSession.queuedMessageSend',
          { messageId }
        )
      )
      // A queued receipt acknowledges the click, not delivery into the active turn.
      if (isCurrent() && result && 'queued' in result && result.queued.state === 'waiting') {
        toast.info(
          pressed && queuedMessageSendAvailability(pressed) === 'when-ready'
            ? translate(
                'components.native-chat.queuedMessages.sendingWhenReady',
                'Not sent yet. It sends as soon as the agent can take it.'
              )
            : translate(
                'components.native-chat.queuedMessages.stillQueued',
                'The chat changed. Your message is still queued.'
              ),
          { position: 'top-center', id: `queued-steer-${messageId}` }
        )
      }
    },
    [capturePresentation, mutate, run]
  )

  const remove = useCallback(
    async (messageId: string): Promise<void> => {
      const isCurrent = capturePresentation()
      await run([messageId], 'delete', async () => {
        const result = await mutate<AgentSessionQueuedMessageDeleteResult>(
          'agentSession.queuedMessageDelete',
          'agentSession.queuedMessageDelete',
          { messageId }
        )
        if (isCurrent() && result && !result.deleted && result.disposition === 'dispatched') {
          alreadySentNotice()
        }
      })
    },
    [capturePresentation, mutate, run]
  )

  // The host's whole queue, in the order a pending drag will leave it: its head is what the shortcut sends.
  const steerOrder = reordered.held
  const mailLeads = steerOrder[0] !== undefined && mail.waitingIds.has(steerOrder[0].messageId)
  const steerHead = useCallback((): boolean => {
    if (!enabled) {
      return false
    }
    const head = headSteerableQueuedMessageCard(steerOrder)
    if (!head || editingMessageId === head.messageId || readInFlight().has(head.messageId)) {
      return false
    }
    void steer(head.messageId)
    return true
  }, [editingMessageId, enabled, readInFlight, steerOrder, steer])
  const steerableHead = enabled ? headSteerableQueuedMessageCard(steerOrder) : null
  // The same checks as the press, read from rendered state, so the composer never offers a dead steer.
  const headSteers =
    steerableHead !== null &&
    editingMessageId !== steerableHead.messageId &&
    !inFlight.has(steerableHead.messageId)

  const resume = useCallback(
    (): Promise<boolean> =>
      run([QUEUE_KEY], 'resume', async () => {
        const result = await mutate<AgentSessionQueuedMessagesResumeResult>(
          'agentSession.queuedMessagesResume',
          'agentSession.queuedMessagesResume',
          {}
        )
        return result?.resumed === true
      }),
    [mutate, run]
  )

  const pending = useCallback(
    (messageId: string): QueuedMessagesPendingAction | null => inFlight.get(messageId) ?? null,
    [inFlight]
  )

  const clearCapable = !allCards.some(
    (card) => card.hold === 'sending' || inFlight.has(card.messageId)
  )
  const queuePending = inFlight.get(QUEUE_KEY) ?? null
  const sendAll = useStructuredAgentSessionQueueBatch(args, {
    cards,
    reordered,
    editing: editingMessageId !== undefined,
    busy: !clearCapable || queuePending !== null,
    run: useCallback(
      (messageIds, action) =>
        readInFlight().size === 0
          ? run([QUEUE_KEY, ...messageIds], 'sendAll', action)
          : Promise.resolve(false),
      [readInFlight, run]
    )
  })
  const clear = useCallback(async (): Promise<boolean> => {
    const messageIds = heldRef.current
      .filter((card) => card.hold !== 'sending')
      .map((card) => card.messageId)
    if (!clearCapable || messageIds.length === 0) {
      return false
    }
    const isCurrent = capturePresentation()
    // Refused while any of these cards is in flight; each shows busy until the whole Clear settles.
    return run([QUEUE_KEY, ...messageIds], 'clear', async () => {
      const action = admit()
      if (!action) {
        return false
      }
      const results = await mapSettledWithConcurrency(
        messageIds,
        CLEAR_DELETE_CONCURRENCY,
        (messageId) =>
          action.write<AgentSessionQueuedMessageDeleteResult>(
            'agentSession.queuedMessageDelete',
            'agentSession.queuedMessageDelete',
            { messageId }
          )
      )
      const dispatched = results.some(
        (result) =>
          result.status === 'fulfilled' &&
          result.value.kind === 'done' &&
          !result.value.value.deleted &&
          result.value.value.disposition === 'dispatched'
      )
      const failure = results.find(
        (result) => result.status === 'fulfilled' && result.value.kind === 'not-done'
      )
      if (isCurrent() && failure?.status === 'fulfilled' && failure.value.kind === 'not-done') {
        toast.error(failure.value.notice)
      }
      if (isCurrent() && dispatched) {
        alreadySentNotice()
      }
      return (
        !dispatched &&
        results.every((result) => result.status === 'fulfilled' && result.value.kind === 'done')
      )
    })
  }, [admit, capturePresentation, clearCapable, run])

  return {
    cards: reordered.cards,
    reorder: reordered.reorder,
    queueCapable: enabled,
    clearCapable,
    pause,
    resume,
    clear,
    sendAll,
    queuePending,
    pending,
    steer,
    remove,
    edit: editing.begin,
    editCapable: editing.capable,
    editor: editing.editor,
    steerHead: headSteers ? steerHead : undefined,
    isWorking,
    steerInterrupts: args.steerInterrupts,
    holds: mail.holds,
    stopping: args.stopping,
    agentMail: mail.agentMail,
    agentMailEditable: mail.agentMailEditable,
    mailLeads
  }
}
