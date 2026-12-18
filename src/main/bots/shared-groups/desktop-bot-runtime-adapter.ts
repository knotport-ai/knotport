import { peopleCompletion, peopleTurnIntent } from './people-turn-delivery'
// Adapts `KnotportRuntimeService` into the Bot turn runtime and Bot Items ports used by
// `desktop-shared-group-bot-runner.ts` so Bots in 1:1 DMs and unified groups run through
// real structured Bot sessions with live step streaming, delegation tools, and Bot Items.
import { randomUUID } from 'node:crypto'
import { BotTurnFailureError } from '../../../shared/bots/bot-turn-failure'
import { runtimeChatHost, stopChat } from '../../external-conversations/external-conversation-chat'
import { endedTurn } from '../../external-conversations/external-conversation-ended-turn'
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
import { sharedBotPendingApprovals } from './shared-bot-pending-approvals'
import {
  getActivePeopleOwnerTurn,
  registerActivePeopleOwnerTurn,
  rememberPeopleBotSession
} from './people-owner-turn-context'
import type { ExecuteBotTurnInput } from './shared-group-bot-runner-types'
import { watchTurnApprovals } from './shared-turn-approvals'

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
      const intent = owner ? await peopleTurnIntent(chat, owner).catch(() => ({})) : {}
      const unregisterPeopleOwnerTurn = owner ? registerActivePeopleOwnerTurn(owner) : () => {}
      const lead = () => {
        const active = getActivePeopleOwnerTurn(effectiveSessionId)
        return active ? active.operationId === operationId : !owner
      }
      try {
        await ensureSharedBotTurnSession({
          runtime,
          chat,
          input,
          effectiveSessionId,
          dotLaunch
        })
        input.signal.throwIfAborted()
        const conversation = chat.deps.store.getConversation(effectiveSessionId)
        if (!conversation) {
          throw new Error(`Bot session unavailable: ${effectiveSessionId}`)
        }

        let settled = false
        let resolveTurn!: (value: { replyText: string }) => void
        let rejectTurn!: (error: Error) => void
        const completionPromise = new Promise<{ replyText: string }>((resolve, reject) => {
          resolveTurn = resolve
          rejectTurn = reject
        })

        const finish = (outcome: { ok: true; replyText: string } | { ok: false; error: Error }) => {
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

        const approvals = watchTurnApprovals(
          runtime,
          chat,
          input,
          effectiveSessionId,
          lead,
          () => settled
        )
        const stopCompletions = chat.subscribeTurnCompletions({
          id: `shared-group-bot:${effectiveSessionId}:${randomUUID()}`,
          sessionId: effectiveSessionId,
          includePrompts: true,
          includeHeld: true,
          onState: (state) => {
            if (
              state.sessionId === effectiveSessionId &&
              approvals.missingFrom(state.pendingPromptIds)
            ) {
              approvals.cleared()
            }
          },
          onClosed: (closedSessionId) => {
            if (closedSessionId === effectiveSessionId) {
              finish({ ok: false, error: new Error('Bot session closed before replying') })
            }
          },
          emit: (event) => {
            if (event.type === 'prompt' && event.prompt.sessionId === effectiveSessionId) {
              approvals.prompt(event.prompt.promptId)
              return
            }
            if (event.type !== 'completion' || event.completion.sessionId !== effectiveSessionId) {
              return
            }
            const { outcome, turnId, journalCursor } = event.completion
            void endedTurn(chat, effectiveSessionId, turnId, journalCursor)
              .then(async (ended) => {
                if (ended.turnItemId) {
                  const disposition = await peopleCompletion(
                    chat,
                    effectiveSessionId,
                    ended.turnItemId,
                    operationId,
                    journalCursor?.epoch
                  )
                  if (disposition === 'unrelated') {
                    return
                  }
                  if (disposition === 'quiet') {
                    finish({ ok: true, replyText: '' })
                    return
                  }
                } else if (input.triggerMessageId) {
                  return
                }
                approvals.reset()
                const replyText = (
                  ended.turnBotProse ??
                  ended.turnProse ??
                  ended.lastAssistantMessage ??
                  ''
                ).trim()
                if (outcome === 'failure' && !replyText) {
                  // The typed facts let failover read the failure; the sentence stays as it was.
                  const failure = ended.failure
                  finish({
                    ok: false,
                    error: new BotTurnFailureError({
                      ...(failure?.kind ? { kind: failure.kind } : {}),
                      ...(failure?.detail?.text ? { detail: failure.detail.text } : {}),
                      ...(failure?.retry?.status !== undefined
                        ? { status: failure.retry.status }
                        : {}),
                      ...(failure?.usageLimit?.resetsAt !== undefined
                        ? { resetsAt: failure.usageLimit.resetsAt }
                        : {}),
                      toolsRan: ended.turnToolsRan === true
                    })
                  })
                  return
                }
                finish({ ok: true, replyText })
              })
              .catch((error: unknown) => {
                finish({
                  ok: false,
                  error: error instanceof Error ? error : new Error(String(error))
                })
              })
          }
        })

        const onAbort = (): void => {
          if (lead()) {
            void stopChat(chat, { sessionId: effectiveSessionId }).catch(() => undefined)
          }
          finish({ ok: false, error: new Error('Bot turn aborted') })
        }
        if (input.signal.aborted) {
          onAbort()
        } else {
          input.signal.addEventListener('abort', onAbort, { once: true })
        }

        try {
          if (input.signal.aborted) {
            return await completionPromise
          }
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
              beforeRun: () => input.signal.throwIfAborted(),
              admitting: () => input.signal.throwIfAborted(),
              delivery: 'queue'
            }
          })
          if (delivery.kind === 'refused') {
            finish({
              ok: false,
              error: new Error(`Bot turn refused: ${delivery.refusal.code}`)
            })
          }
          return await completionPromise
        } finally {
          if (lead()) {
            sharedBotPendingApprovals.clearSession(effectiveSessionId)
          }
          input.signal.removeEventListener('abort', onAbort)
          approvals.stop()
          stopCompletions()
        }
      } finally {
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
