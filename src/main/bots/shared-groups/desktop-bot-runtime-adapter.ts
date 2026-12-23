import { peopleTurnIntent } from './people-turn-delivery'
// Adapts `KnotportRuntimeService` into the Bot turn runtime and Bot Items ports used by
// `desktop-shared-group-bot-runner.ts` so Bots in 1:1 DMs and unified groups run through
// real structured Bot sessions with live step streaming, delegation tools, and Bot Items.
import { randomUUID } from 'node:crypto'
import { runtimeChatHost, stopChat } from '../../external-conversations/external-conversation-chat'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { mintAgentSessionOperationId } from '../../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { sendAgentTurn } from '../../runtime/orchestration/turn-delivery/send-agent-turn'
import { botMessageBody } from '../bot-chat-delivery'
import {
  createRuntimeBotItemsPort,
  ensureSharedBotTurnSession,
  resolveOpenAiDotsSharedTurnLaunchOptions
} from './desktop-bot-shared-turn'
import type { SharedGroupBotItemsPort } from './shared-group-bot-item-projector'
import { recordSharedBotRunSession } from './shared-bot-run-sessions'
import { sharedBotPendingApprovals } from './shared-bot-pending-approvals'
import {
  getActivePeopleOwnerTurn,
  registerActivePeopleOwnerTurn,
  rememberPeopleBotSession
} from './people-owner-turn-context'
import type { ExecuteBotTurnInput } from './shared-group-bot-runner-types'
import { watchTurnApprovals } from './shared-turn-approvals'
import { withdrawQueuedTurn } from './shared-turn-queue-withdrawal'
import { createSharedTurnSettlement, type SharedTurnOutcome } from './shared-turn-settlement'
import { startSharedTurnWatchdog } from './shared-turn-watchdog'

export {
  createRuntimeBotItemsPort,
  resolveEffectiveSharedBotSessionId,
  resolveOpenAiDotsSharedTurnLaunchOptions,
  type OpenAiDotsSharedTurnLaunchOptions
} from './desktop-bot-shared-turn'

export type DesktopBotRuntimeAdapter = {
  runTurn: (input: ExecuteBotTurnInput) => Promise<{ replyText: string }>
  stopSession: (sessionId: string) => Promise<void>
  botItems?: SharedGroupBotItemsPort
}

export function createKnotportRuntimeBotAdapter(
  runtime: KnotportRuntimeService
): DesktopBotRuntimeAdapter {
  const chats = runtimeChatHost(runtime)
  const derivedSessionsByBase = new Map<string, Set<string>>()
  const trackSession = (baseSessionId: string, effectiveSessionId: string): void => {
    let tracked = derivedSessionsByBase.get(baseSessionId)
    if (!tracked) {
      tracked = new Set()
      derivedSessionsByBase.set(baseSessionId, tracked)
    }
    tracked.add(effectiveSessionId)
  }

  return {
    runTurn: async (input) => {
      input.signal.throwIfAborted()
      const chat = await chats.ensure()
      if (!chat) {
        throw new Error('Structured agent session host unavailable')
      }
      const dotLaunch = resolveOpenAiDotsSharedTurnLaunchOptions(
        input.sessionId,
        input.bot,
        input.policy
      )
      const effectiveSessionId = dotLaunch.sessionId
      trackSession(input.sessionId, effectiveSessionId)
      if (input.runId) {
        recordSharedBotRunSession(input.runId, input.bot.id, effectiveSessionId)
        runtime.getOrchestrationDb?.()?.bindSharedBotRunSession?.(input.runId, effectiveSessionId)
      }
      rememberPeopleBotSession(input.sessionId)
      rememberPeopleBotSession(effectiveSessionId)
      const operationId = mintAgentSessionOperationId(Date.now())
      const owner =
        input.policy.isOwnerRequest &&
        !input.policy.confined &&
        input.joinedIn !== true &&
        !effectiveSessionId.includes('-confined-')
          ? {
              operationId,
              triggerMessageId: input.triggerMessageId,
              threadId: input.threadId,
              sessionId: effectiveSessionId,
              botId: input.bot.id,
              conversationId: input.conversationId,
              conversationKind: input.conversationKind,
              conversationTitle: input.conversationTitle ?? '',
              ownerAccountId: input.policy.ownerAccountId,
              runId: input.runId ?? ''
            }
          : null
      let settled = false
      let resolveTurn!: (value: { replyText: string }) => void
      let rejectTurn!: (error: Error) => void
      const completionPromise = new Promise<{ replyText: string }>((resolve, reject) => {
        resolveTurn = resolve
        rejectTurn = reject
      })
      // It may settle before anything awaits it.
      completionPromise.catch(() => undefined)
      const finish = (outcome: SharedTurnOutcome): void => {
        if (settled) {
          return
        }
        settled = true
        if (lead()) {
          sharedBotPendingApprovals.clearSession(effectiveSessionId)
        }
        if (outcome.ok) {
          resolveTurn({ replyText: outcome.replyText })
        } else {
          rejectTurn(outcome.error)
        }
      }
      let unregisterPeopleOwnerTurn = (): void => {}
      const lead = (): boolean => {
        const active = getActivePeopleOwnerTurn(effectiveSessionId)
        return active ? active.operationId === operationId : !owner
      }

      let approvals: ReturnType<typeof watchTurnApprovals> | null = null
      const settlement = createSharedTurnSettlement({
        chat,
        sessionId: effectiveSessionId,
        operationId,
        triggered: Boolean(input.triggerMessageId),
        finish,
        beforeReply: () => approvals?.reset()
      })
      let queuedMessageId: string | null = null
      // Nothing of a turn that was given up on may run or answer later.
      const giveUp = (error: Error): void => {
        if (lead()) {
          void stopChat(chat, { sessionId: effectiveSessionId }).catch(() => undefined)
        }
        if (queuedMessageId) {
          void withdrawQueuedTurn(chat, effectiveSessionId, queuedMessageId)
        }
        finish({ ok: false, error })
      }
      const refuseOnceSettled = (): void => {
        input.signal.throwIfAborted()
        if (settled) {
          throw new Error('Bot turn already settled')
        }
      }
      const onAbort = (): void => giveUp(new Error('Bot turn aborted'))
      input.signal.addEventListener('abort', onAbort, { once: true })
      const watchdog = startSharedTurnWatchdog({
        look: () => {
          const work = chat.publishedWork(effectiveSessionId)
          const awaitingOwner = Boolean(work?.actionablePrompts.length)
          const busy = awaitingOwner || Boolean(work?.activeTurn)
          if (busy) {
            input.callbacks.onAlive?.()
          }
          return { busy, awaitingOwner }
        },
        started: settlement.started,
        onIdle: settlement.checkSent,
        onExpired: giveUp
      })
      let stopCompletions = (): void => {}
      const run = async (): Promise<void> => {
        const intent = owner ? await peopleTurnIntent(chat, owner).catch(() => ({})) : {}
        refuseOnceSettled()
        if (owner) {
          unregisterPeopleOwnerTurn = registerActivePeopleOwnerTurn(owner)
        }
        await ensureSharedBotTurnSession({ runtime, chat, input, effectiveSessionId, dotLaunch })
        refuseOnceSettled()
        const conversation = chat.deps.store.getConversation(effectiveSessionId)
        if (!conversation) {
          throw new Error(`Bot session unavailable: ${effectiveSessionId}`)
        }
        const watched = watchTurnApprovals(
          runtime,
          chat,
          {
            ...input,
            callbacks: {
              ...input.callbacks,
              onStepEvent: (event) => {
                if (event.kind === 'tool') {
                  watchdog.noteActivity()
                }
                input.callbacks.onStepEvent(event)
              }
            }
          },
          effectiveSessionId,
          lead,
          () => settled
        )
        approvals = watched
        stopCompletions = chat.subscribeTurnCompletions({
          id: `shared-group-bot:${effectiveSessionId}:${randomUUID()}`,
          sessionId: effectiveSessionId,
          includePrompts: true,
          includeHeld: true,
          onState: (state) => {
            if (
              state.sessionId === effectiveSessionId &&
              watched.missingFrom(state.pendingPromptIds)
            ) {
              watched.cleared()
            }
          },
          onClosed: (closedSessionId) => {
            if (closedSessionId === effectiveSessionId) {
              finish({ ok: false, error: new Error('Bot session closed before replying') })
            }
          },
          emit: (event) => {
            if (event.type === 'prompt' && event.prompt.sessionId === effectiveSessionId) {
              watched.prompt(event.prompt.promptId)
            } else if (
              event.type === 'completion' &&
              event.completion.sessionId === effectiveSessionId
            ) {
              settlement.completed(event.completion)
            }
          }
        })
        input.callbacks.onStepEvent({ kind: 'phase', phase: 'working' })
        const delivery = await sendAgentTurn({
          kind: 'structured-session',
          host: chat,
          sessionId: effectiveSessionId,
          callerKey: `shared-bot:${input.bot.id}`,
          turn: {
            body: botMessageBody(input.prompt),
            personsMessage: true,
            operationId,
            ...(owner?.triggerMessageId && owner.runId
              ? { ownerBotId: owner.botId, ...intent }
              : {}),
            expectedRuntimeFence: conversation.currentFence,
            beforeRun: refuseOnceSettled,
            admitting: refuseOnceSettled,
            delivery: 'queue'
          }
        })
        if (delivery.kind === 'refused') {
          throw new Error(`Bot turn refused: ${delivery.refusal.code}`)
        }
        if (delivery.kind === 'queued') {
          queuedMessageId = delivery.clientMessageId
          if (settled) {
            void withdrawQueuedTurn(chat, effectiveSessionId, queuedMessageId)
          }
        }
        settlement.sentAs({
          clientMessageId: delivery.clientMessageId,
          fingerprint: delivery.commandFingerprint
        })
      }
      // Never awaited alone: a start or a send that hangs must not hold the turn past its watchdog.
      const cleanup = (): void => {
        watchdog.stop()
        input.signal.removeEventListener('abort', onAbort)
        approvals?.stop()
        stopCompletions()
      }
      void run()
        .catch((error: unknown) =>
          finish({ ok: false, error: error instanceof Error ? error : new Error(String(error)) })
        )
        .finally(() => {
          if (settled) {
            cleanup()
            unregisterPeopleOwnerTurn()
          }
        })
      try {
        return await completionPromise
      } finally {
        if (lead()) {
          sharedBotPendingApprovals.clearSession(effectiveSessionId)
        }
        cleanup()
        unregisterPeopleOwnerTurn()
      }
    },
    stopSession: async (sessionId) => {
      const targets = new Set<string>([sessionId, ...(derivedSessionsByBase.get(sessionId) ?? [])])
      derivedSessionsByBase.delete(sessionId)
      for (const target of targets) {
        sharedBotPendingApprovals.clearSession(target)
      }
      const chat = chats.current()
      if (!chat) {
        return
      }
      for (const target of targets) {
        runtime.clearOpenAiDotsSessionLaunchOptions?.(target)
        runtime.clearSessionConfinementPolicy?.(target)
        await stopChat(chat, { sessionId: target }).catch(() => undefined)
      }
    },
    botItems: createRuntimeBotItemsPort(() => runtime)
  }
}
