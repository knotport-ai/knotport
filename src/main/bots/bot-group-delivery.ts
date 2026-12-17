import { assertTurnActive, recordTurnError } from './bot-group-turn-admission'
export { assertGroupQueuedMessageAllowed } from './bot-group-turn-admission'
import { prepareAutomationInput } from '../security/taint-policy'
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import type { z } from 'zod'
import type { BotGroupMessage, BotGroupSend, BotGroupTurn } from '../../shared/bots/bot-group'
import { botGroupAudience } from '../../shared/bots/bot-group-mentions'
import { cutBotGroupThreadTitle } from '../../shared/bots/bot-group-schema'
import { stripSentImagePromptMarkers } from '../../shared/native-chat/transcript/images/native-chat-sent-image-prompt-markers'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { sendAgentTurn } from '../runtime/orchestration/turn-delivery/send-agent-turn'
import { agentSessionSendBodyFingerprint } from '../../shared/agent-session/requests/structured-agent-session-send-mutation'
import {
  getAgentSessionAttachmentClaimer,
  getAgentSessionAttachmentStore
} from '../native-chat/agent-session-attachments/agent-session-attachment-store-registry'
import { hasAttachmentStoreReference } from './bot-attachment-images'
import { admitBotGroupMessageAttachments, botGroupMessageSummary } from './bot-group-attachments'
import { requireStructuredHost } from './bot-chat-session'
import { botRunAdmission, type BotRunFields } from './bot-run-message-body'
import { requireGroupBots } from './bot-group-membership'
import type { BotGroupRuntime } from './bot-group-runtime'
import { settleDeadGroupMailTurns } from './bot-group-dead-mail-turns'
import { observeGroupOwnerTurns, reserveGroupTurns } from './bot-group-turn-reservation'
import { botGroupTurnBody } from './bot-group-turn-body'
import { deliverRemoteAsks } from './bot-group-remote'
import { collectRemoteAnswers, presentPageAnswers } from './bot-group-remote-answers'
import { remoteAsksFor } from './bot-group-remote-question'

export type SendBotGroupMessageOptions = {
  /** This host's own window sent: local dropped images are copied into the store. */
  owner?: () => boolean
  local?: boolean
}

export async function sendBotGroupMessage(
  groups: BotGroupRuntime,
  input: z.infer<typeof BotGroupSend>,
  options: SendBotGroupMessageOptions = {}
): Promise<BotGroupMessage> {
  // The remote questions of a post stored by this call; a replayed send dispatches none.
  const targets =
    options.owner?.() && !groups.store.message(input.messageId)
      ? observeGroupOwnerTurns(groups.store.room(input.groupId, input.threadId))
      : undefined
  let remoteBodies: Map<string, string> | null = null
  const message = await runKeyedSerializedOperation(groups.queues, input.groupId, async () => {
    const existing = groups.store.message(input.messageId)
    if (existing) {
      if (
        existing.groupId !== input.groupId ||
        existing.threadId !== input.threadId ||
        existing.text !== input.text ||
        (existing.images?.length ?? 0) !== (input.images?.length ?? 0)
      ) {
        throw new BotFailureError('groupMessageIdReused')
      }
      return existing
    }
    const group = groups.store.room(input.groupId, input.threadId)
    if (group.revision !== input.revision) {
      throw new BotFailureError('groupChangedBeforeSend')
    }
    if (group.members.length === 0) {
      throw new BotFailureError('groupEmptyBeforeSend')
    }
    const bots = requireGroupBots(
      groups,
      group.members.map((member) => member.botId)
    )
    const requestedImages = input.images ?? []
    const audience = botGroupAudience(
      stripSentImagePromptMarkers(input.text, requestedImages.length),
      group,
      bots
    )
    if (requestedImages.length > 0 || hasAttachmentStoreReference(input.text)) {
      await groups.runtime.ensureStructuredAgentSessionHost().catch(() => undefined)
    }
    const images = await admitBotGroupMessageAttachments(
      {
        store: getAgentSessionAttachmentStore(),
        local: options.local === true,
        claim: getAgentSessionAttachmentClaimer(),
        memberSessionIds: group.members.map((member) => member.sessionId)
      },
      input.text,
      requestedImages
    )
    const reserved = await reserveGroupTurns(
      groups,
      group,
      input.threadId,
      bots,
      audience.ids,
      undefined,
      await targets
    )
    const { contexts, history, completed } = reserved
    const turns = audience.joinedIn
      ? reserved.turns.map((turn) => ({ ...turn, joinedIn: true as const }))
      : reserved.turns
    const remote = remoteAsksFor(
      group,
      audience.ids,
      history,
      completed,
      { id: input.messageId, text: input.text, images },
      groups.store.get(group.id).name
    )
    if (targets && !options.owner?.()) {
      throw new BotFailureError('groupRequestUnverifiable')
    }
    const stored = groups.store.append(
      {
        id: input.messageId,
        groupId: group.id,
        ...(input.threadId ? { threadId: input.threadId } : {}),
        author: { kind: 'owner' },
        text: input.text,
        ...(images.length > 0 ? { images } : {}),
        createdAt: Date.now(),
        turns,
        ...(remote ? { remoteAsks: remote.asks } : {})
      },
      contexts
    )
    groups.store.setLatest(
      group.id,
      { authorName: null, text: botGroupMessageSummary(stored), at: stored.createdAt },
      { post: stored.sequence }
    )
    if (input.threadId) {
      titleThread(groups, input.threadId, stored)
    }
    remoteBodies = remote?.bodies ?? null
    return stored
  })
  // Marks its asks in flight before any reader can see the post.
  void deliverRemoteAsks(groups, message, remoteBodies)
  groups.changed(message.groupId)
  for (const turn of message.turns) {
    void deliverTurn(groups, message, turn)
  }
  return message
}

/** A thread is named by its first post, cut to one line, unless its owner named it first. */
function titleThread(groups: BotGroupRuntime, threadId: string, message: BotGroupMessage): void {
  const group = groups.store.get(message.groupId)
  if (group.threads?.find((thread) => thread.id === threadId)?.title) {
    return
  }
  const title = cutBotGroupThreadTitle(botGroupMessageSummary(message))
  const titled = {
    ...group,
    threads: group.threads?.map((thread) =>
      thread.id === threadId ? { ...thread, title } : thread
    )
  }
  groups.store.put(titled)
  groups.named(titled)
}

/** Resolves to the sent body's fingerprint once the member's session took the turn. `run`: the
 *  automation run this post is, sent as that run like a run in any other chat. */
export async function deliverTurn(
  groups: BotGroupRuntime,
  message: BotGroupMessage,
  turn: BotGroupTurn,
  run?: BotRunFields
): Promise<string | undefined> {
  const context = groups.store.pendingContext(turn.operationId)
  if (context === null || groups.deliveries.has(turn.operationId)) {
    return undefined
  }
  let release: (() => void) | undefined
  groups.deliveries.add(turn.operationId)
  try {
    const host = await requireStructuredHost(groups.runtime)
    if (await (await host.journalReads(turn.sessionId)).operationSent(turn.operationId)) {
      return undefined
    }
    const beforeRun = () => assertTurnActive(groups, message, turn, run)
    beforeRun()
    // A hand-off serves the person's post it continues, whose words and images it carries.
    const original =
      message.mentioned && message.rootRequestId
        ? groups.store.message(message.rootRequestId)
        : message
    if (
      !original ||
      original.groupId !== message.groupId ||
      original.threadId !== message.threadId
    ) {
      throw new BotFailureError('groupRequestUnverifiable')
    }
    const automationTaint =
      original.automationTaint ?? message.automationTaint ?? run?.automationTaint
    if (automationTaint) {
      release = prepareAutomationInput(turn.sessionId, automationTaint)
    }
    const body = botGroupTurnBody({
      message,
      original,
      joinedIn: turn.joinedIn,
      botName: turn.botName,
      roomName: groups.store.get(message.groupId).name,
      context,
      run
    })
    const outcome = await sendAgentTurn({
      kind: 'structured-session',
      host,
      sessionId: turn.sessionId,
      callerKey: `bot-group:${message.threadId ?? message.groupId}:${turn.botId}`,
      turn: {
        body,
        automationTaint,
        turnLimit: automationTaint ? 'ask' : undefined,
        operationId: turn.operationId,
        expectedRuntimeFence: host.deps.store.requireWritableRecord(turn.sessionId).lease
          .runtimeFence,
        delivery: 'queue',
        personsMessage: true,
        ...(turn.ownerPost &&
        message.author.kind === 'owner' &&
        !run &&
        !message.automationRun &&
        !message.mentioned
          ? {
              ownerBotId: turn.botId,
              botTurnEpoch: turn.botTurnEpoch,
              steerIntoTurnItemId: message.text.trimStart().startsWith('/')
                ? undefined
                : turn.steerIntoTurnItemId,
              admitting: beforeRun
            }
          : {}),
        beforeRun,
        ...botRunAdmission(run, beforeRun, turn.sessionId, turn.operationId, body)
      }
    })
    if (outcome.kind === 'refused') {
      throw new Error(outcome.refusal.message)
    }
    return agentSessionSendBodyFingerprint(turn.sessionId, body)
  } catch (error) {
    recordTurnError(groups, message.id, turn.operationId, error)
    return undefined
  } finally {
    release?.()
    groups.store.delivered([turn.operationId])
    groups.deliveries.delete(turn.operationId)
    groups.changed(message.groupId)
  }
}

/** At startup: a crash between reservation and native admission replays the same operation,
 *  never a fresh turn. */
export function resumePendingGroupDeliveries(groups: BotGroupRuntime): void {
  if (!groups.runtime.bots.enabled()) {
    return
  }
  for (const { message, turn } of groups.store.pending()) {
    void deliverTurn(groups, message, turn)
  }
}

/** One room's latest page; its `group` carries that room's member sessions. */
export function readBotGroup(
  groups: BotGroupRuntime,
  groupId: string,
  beforeSequence?: number,
  threadId?: string
) {
  const group = groups.store.room(groupId, threadId)
  const messages = collectRemoteAnswers(
    groups,
    groups.store.roomMessages(groupId, threadId, 40, beforeSequence)
  )
  settleDeadGroupMailTurns(groups, messages)
  return {
    group,
    // Saved replies feed later posts' context only; the room renders each turn from its chat.
    messages: presentPageAnswers(messages).map(({ mailFollowUp: _mailFollowUp, ...message }) => ({
      ...message,
      turns: message.turns.map(({ reply: _reply, ...turn }) => turn)
    })),
    hasEarlier:
      messages.length > 0 &&
      groups.store.roomMessages(groupId, threadId, 1, messages[0].sequence).length > 0
  }
}
