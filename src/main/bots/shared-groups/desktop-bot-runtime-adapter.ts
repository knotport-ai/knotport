import { peopleCompletion, peopleTurnIntent } from './people-turn-delivery'
// Adapts `KnotportRuntimeService` into the Bot turn runtime and Bot Items ports used by
// `desktop-shared-group-bot-runner.ts` so Bots in 1:1 DMs and unified groups run through
// real structured Bot sessions with live step streaming, delegation tools, and Bot Items.
import { randomUUID } from 'node:crypto'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import {
  chatPaneKey,
  runtimeChatHost,
  stopChat
} from '../../external-conversations/external-conversation-chat'
import { endedTurn } from '../../external-conversations/external-conversation-ended-turn'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { mintAgentSessionOperationId } from '../../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { sendAgentTurn } from '../../runtime/orchestration/turn-delivery/send-agent-turn'
import { botMessageBody } from '../bot-chat-delivery'
import {
  approvalPromptDetails,
  createRuntimeBotItemsPort,
  ensureSharedBotTurnSession,
  resolveOpenAiDotsSharedTurnLaunchOptions
} from './desktop-bot-shared-turn'
import type { SharedGroupBotItemsPort } from './shared-group-bot-item-projector'
import {
  recordSharedBotPendingApproval,
  sharedBotPendingApprovals
} from './shared-bot-pending-approvals'
import {
  getActivePeopleOwnerTurn,
  registerActivePeopleOwnerTurn,
  rememberPeopleBotSession
} from './people-owner-turn-context'
import type { ExecuteBotTurnInput } from './shared-group-bot-runner-types'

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
        const paneKey = chatPaneKey(effectiveSessionId)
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

        const approvalConversationId = input.approvalConversationId ?? input.conversationId
        let activeApprovalPromptId: string | null = null
        const notifyApprovalCleared = (): void => {
          if (settled || activeApprovalPromptId === null) {
            return
          }
          const clearedPromptId = activeApprovalPromptId
          activeApprovalPromptId = null
          sharedBotPendingApprovals.remove(effectiveSessionId, clearedPromptId)
          void input.callbacks.onResumedWorking().catch(() => undefined)
        }

        const stopTransitions = runtime.agentTransitions.subscribe((change) => {
          if (settled || !lead() || change.paneKey !== paneKey) {
            return
          }
          const row = runtime.agentTransitions.latestRow(paneKey)
          if (!row) {
            return
          }
          const leadState = (row.mainAgent ?? row).state
          if (
            activeApprovalPromptId !== null &&
            leadState === 'working' &&
            !chat
              .publishedWork(effectiveSessionId)
              ?.actionablePrompts.some((item) => item.itemId === activeApprovalPromptId)
          ) {
            notifyApprovalCleared()
          }
          if (row.toolName) {
            input.callbacks.onStepEvent({ kind: 'tool', toolName: row.toolName })
            return
          }
          if (leadState === 'working') {
            input.callbacks.onStepEvent({ kind: 'phase', phase: 'working' })
          }
        })

        const stopCompletions = chat.subscribeTurnCompletions({
          id: `shared-group-bot:${effectiveSessionId}:${randomUUID()}`,
          sessionId: effectiveSessionId,
          includePrompts: true,
          includeHeld: true,
          onState: (state) => {
            if (
              state.sessionId === effectiveSessionId &&
              activeApprovalPromptId !== null &&
              !state.pendingPromptIds.includes(activeApprovalPromptId)
            ) {
              notifyApprovalCleared()
            }
          },
          onClosed: (closedSessionId) => {
            if (closedSessionId === effectiveSessionId) {
              finish({ ok: false, error: new Error('Bot session closed before replying') })
            }
          },
          emit: (event) => {
            if (event.type === 'prompt' && event.prompt.sessionId === effectiveSessionId) {
              if (!lead() || settled || activeApprovalPromptId === event.prompt.promptId) {
                return
              }
              const promptId = event.prompt.promptId
              activeApprovalPromptId = promptId
              const publishedItem = chat
                .publishedWork(effectiveSessionId)
                ?.actionablePrompts.find((item) => item.itemId === promptId)
              const promptMeta = {
                sessionId: effectiveSessionId,
                promptId,
                botId: input.bot.id,
                botName: input.bot.name,
                conversationId: approvalConversationId,
                ownerAccountId: input.policy.ownerAccountId,
                ownerRequest: input.policy.isOwnerRequest,
                runId: input.runId
              }
              const reportApproval = (item: AgentJournalRenderItem | undefined): void => {
                if (settled || activeApprovalPromptId !== promptId) {
                  return
                }
                recordSharedBotPendingApproval({ ...promptMeta, item })
                void input.callbacks
                  .onNeedsOwnerApproval(approvalPromptDetails(item))
                  .catch(() => undefined)
              }
              if (publishedItem) {
                reportApproval(publishedItem)
              } else {
                recordSharedBotPendingApproval(promptMeta)
                void chat
                  .currentWork(effectiveSessionId)
                  .then((work) =>
                    reportApproval(
                      work?.actionablePrompts().find((item) => item.itemId === promptId)
                    )
                  )
                  .catch(() => reportApproval(undefined))
              }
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
                activeApprovalPromptId = null
                const replyText = (
                  ended.turnBotProse ??
                  ended.turnProse ??
                  ended.lastAssistantMessage ??
                  ''
                ).trim()
                if (outcome === 'failure' && !replyText) {
                  finish({
                    ok: false,
                    error: new Error(
                      ended.failure?.kind
                        ? `Bot turn failed: ${ended.failure.kind}`
                        : 'Bot turn failed'
                    )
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
          stopTransitions()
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
