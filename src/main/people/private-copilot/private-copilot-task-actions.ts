// Explicit owner task actions (Save, Delegate, Cancel) for Group/People Private Copilot.
// Writes private Bot Items strictly to account-isolated `bot-items-people-<hash>.sqlite`.
import { randomUUID } from 'node:crypto'
import type { Bot } from '../../../shared/bot-types'
import { OWNER_ACTS_FOR } from '../../../shared/bots/bot-acts-for'
import { BOT_ITEM_LIMITS } from '../../../shared/bots/bot-items'
import type { BotId, ConversationId } from '../../../shared/conversations/chat-view'
import type { AccountId } from '../../../shared/conversations/people'
import type {
  PrivateCopilotSuggestion,
  PrivateCopilotTask
} from '../../../shared/conversations/private-copilot'
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import type { BotItemAddInput, BotItemWriteOutcome } from '../../bots/bot-items-input'
import type { BotItemsPeopleScope } from '../../bots/bot-items-people-scope'
import { canDelegateLocalBot } from '../../bots/native-task-delegation'
import type { ActiveConversationMembership } from './private-copilot-guards'
import type { PrivateCopilotStore } from './private-copilot-store'

export type PrivateCopilotPrivateItemsPort = {
  add: (
    scope: BotItemsPeopleScope,
    input: BotItemAddInput,
    actor: { kind: 'bot'; botId: string; chatId: string }
  ) => Promise<BotItemWriteOutcome>
  cancel: (
    scope: BotItemsPeopleScope,
    uid: string,
    reason: string,
    actor: { kind: 'bot'; botId: string; chatId: string }
  ) => Promise<void>
}

export type PrivateCopilotDelegatePort = {
  delegate: (args: {
    target: Bot
    modelHint: string | null
    title: string
    scope: string
    sourceLink: string
    conversationTitle: string
  }) => Promise<{ sessionId: string; providerAgent: Bot['agent']; providerModel: string | null }>
  cancelSession?: (sessionId: string) => Promise<void>
}

export type PrivateCopilotActionContext = {
  accountId: AccountId
  store: PrivateCopilotStore
  membership: ActiveConversationMembership
  listLocalBots: () => readonly Bot[]
  privateItems: PrivateCopilotPrivateItemsPort
  delegatePort: PrivateCopilotDelegatePort
  isWriteFenceValid: () => boolean
  now: () => number
  emit: (conversationId: ConversationId) => void
}

export type PrivateCopilotMutationResult<T> = ({ ok: true } & T) | { ok: false; error: string }

/** Always prefixed with `private-bot-` so shared `bot-items.sqlite` triggers refuse it defensively. */
export function privateCopilotChatId(conversationId: ConversationId): string {
  return `private-bot-copilot-${conversationId}`
}

async function addScopedPrivateItem(
  ctx: PrivateCopilotActionContext,
  args: {
    conversationId: ConversationId
    botId: string
    title: string
    scope: string
    status: 'planned' | 'working'
    sourceLink: string
  }
): Promise<BotItemWriteOutcome> {
  const chatId = privateCopilotChatId(args.conversationId)
  return ctx.privateItems.add(
    { accountId: ctx.accountId, conversationId: args.conversationId },
    {
      ownerBotId: args.botId,
      chatId,
      source: { kind: 'chat', title: ctx.membership.title },
      actsForAccounts: [ctx.accountId],
      actsFor: [...OWNER_ACTS_FOR],
      title: args.title,
      description: sliceAtCodeUnitLimit(args.scope, BOT_ITEM_LIMITS.description),
      status: args.status,
      links: [{ kind: 'url', ref: args.sourceLink }],
      startedIn: `${ctx.membership.kind === 'direct' ? 'dm' : 'group'}:${args.conversationId}`
    },
    { kind: 'bot', botId: args.botId, chatId }
  )
}

function finalizeTaskRecord(
  ctx: PrivateCopilotActionContext,
  suggestion: PrivateCopilotSuggestion,
  task: PrivateCopilotTask,
  nextSuggestionStatus: 'saved' | 'delegated',
  notification: { title: string; body: string }
): PrivateCopilotTask {
  if (!ctx.store.insertTaskIfNew(task)) {
    const winner = ctx.store.getTaskBySourceMessage(task.conversationId, suggestion.sourceMessageKey)
    if (winner) {
      return winner
    }
  }
  ctx.store.updateSuggestionStatus(task.conversationId, suggestion.id, nextSuggestionStatus, task.createdAtMs)
  ctx.store.insertNotification({
    id: randomUUID(),
    conversationId: task.conversationId,
    kind: 'task_update',
    title: notification.title,
    body: notification.body,
    sourceLink: suggestion.sourceLink,
    createdAtMs: task.createdAtMs,
    readAtMs: null
  })
  ctx.emit(task.conversationId)
  return task
}

export async function savePrivateTaskAction(
  ctx: PrivateCopilotActionContext,
  args: { conversationId: ConversationId; suggestionId: string; title?: string; scope?: string; botId?: BotId }
): Promise<PrivateCopilotMutationResult<{ task: PrivateCopilotTask }>> {
  const suggestion = ctx.store.getSuggestion(args.conversationId, args.suggestionId)
  if (!suggestion || suggestion.status === 'dismissed') {
    return { ok: false, error: 'Suggestion is no longer available.' }
  }
  const existing = ctx.store.getTaskBySourceMessage(args.conversationId, suggestion.sourceMessageKey)
  if (existing) {
    return { ok: true, task: existing }
  }
  const eligible = ctx.listLocalBots().filter(canDelegateLocalBot)
  const chosenBot = (args.botId ? eligible.find((b) => b.id === args.botId) : undefined) ?? eligible[0]
  const botId = chosenBot?.id ?? 'private-copilot'
  const botName = chosenBot?.name ?? 'Private task'
  const title = sliceAtCodeUnitLimit((args.title ?? suggestion.title).trim(), BOT_ITEM_LIMITS.title)
  const scope = (args.scope ?? suggestion.suggestedScope).trim()
  if (!title || !scope) {
    return { ok: false, error: 'Review the task title and scope first.' }
  }
  const outcome = await addScopedPrivateItem(ctx, {
    conversationId: args.conversationId,
    botId,
    title,
    scope,
    status: 'planned',
    sourceLink: suggestion.sourceLink
  })
  if (!ctx.isWriteFenceValid()) {
    const chatId = privateCopilotChatId(args.conversationId)
    await ctx.privateItems
      .cancel(
        { accountId: ctx.accountId, conversationId: args.conversationId },
        outcome.uid,
        'Session changed before task save completed.',
        { kind: 'bot', botId, chatId }
      )
      .catch(() => undefined)
    return { ok: false, error: 'The conversation session changed. Please try again.' }
  }
  const nowMs = ctx.now()
  const task = finalizeTaskRecord(
    ctx,
    suggestion,
    {
      id: randomUUID(),
      conversationId: args.conversationId,
      conversationKind: ctx.membership.kind,
      suggestionId: suggestion.id,
      sourceMessageKey: suggestion.sourceMessageKey,
      sourceLink: suggestion.sourceLink,
      sourceClientId: suggestion.sourceClientId,
      botItemUid: outcome.uid,
      targetBotId: botId,
      targetBotName: botName,
      delegatedSessionId: null,
      providerAgent: null,
      providerModel: null,
      title,
      scope,
      status: 'planned',
      progressNote: 'Saved privately to your account.',
      resultSummary: null,
      createdAtMs: nowMs,
      updatedAtMs: nowMs
    },
    'saved',
    { title: `Saved private task: ${title}`, body: 'Stored privately for your account only.' }
  )
  return { ok: true, task }
}

export async function delegatePrivateTaskAction(
  ctx: PrivateCopilotActionContext,
  args: {
    conversationId: ConversationId
    suggestionId: string
    targetBotId: BotId
    scope: string
    activeModel?: string | null
  }
): Promise<PrivateCopilotMutationResult<{ task: PrivateCopilotTask }>> {
  const suggestion = ctx.store.getSuggestion(args.conversationId, args.suggestionId)
  if (!suggestion || suggestion.status === 'dismissed') {
    return { ok: false, error: 'Suggestion is no longer available.' }
  }
  const existing = ctx.store.getTaskBySourceMessage(args.conversationId, suggestion.sourceMessageKey)
  if (existing) {
    return { ok: true, task: existing }
  }
  const target = ctx.listLocalBots().find((bot) => bot.id === args.targetBotId)
  if (!target || !canDelegateLocalBot(target)) {
    return { ok: false, error: 'Choose an active local Bot before delegating.' }
  }
  const scope = args.scope.trim()
  if (!scope) {
    return { ok: false, error: 'Review the task scope before delegating.' }
  }
  const title = sliceAtCodeUnitLimit(scope.replace(/\s+/g, ' '), BOT_ITEM_LIMITS.title)
  let launched: { sessionId: string; providerAgent: Bot['agent']; providerModel: string | null }
  try {
    launched = await ctx.delegatePort.delegate({
      target,
      modelHint: args.activeModel ?? null,
      title,
      scope,
      sourceLink: suggestion.sourceLink,
      conversationTitle: ctx.membership.title
    })
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error && error.message.trim()
          ? error.message
          : 'Sign in to an available provider before delegating.'
    }
  }
  if (!ctx.isWriteFenceValid()) {
    await ctx.delegatePort.cancelSession?.(launched.sessionId).catch(() => undefined)
    return { ok: false, error: 'The conversation session changed. Delegation was canceled.' }
  }
  const outcome = await addScopedPrivateItem(ctx, {
    conversationId: args.conversationId,
    botId: target.id,
    title,
    scope,
    status: 'working',
    sourceLink: suggestion.sourceLink
  })
  const nowMs = ctx.now()
  const candidate: PrivateCopilotTask = {
    id: randomUUID(),
    conversationId: args.conversationId,
    conversationKind: ctx.membership.kind,
    suggestionId: suggestion.id,
    sourceMessageKey: suggestion.sourceMessageKey,
    sourceLink: suggestion.sourceLink,
    sourceClientId: suggestion.sourceClientId,
    botItemUid: outcome.uid,
    targetBotId: target.id,
    targetBotName: target.name,
    delegatedSessionId: launched.sessionId,
    providerAgent: launched.providerAgent,
    providerModel: launched.providerModel,
    title,
    scope,
    status: 'working',
    progressNote: `Delegated to ${target.name} in a private sub-thread.`,
    resultSummary: null,
    createdAtMs: nowMs,
    updatedAtMs: nowMs
  }
  const saved = finalizeTaskRecord(ctx, suggestion, candidate, 'delegated', {
    title: `Delegated to ${target.name}`,
    body: title
  })
  if (saved.id !== candidate.id) {
    await ctx.delegatePort.cancelSession?.(launched.sessionId).catch(() => undefined)
  }
  return { ok: true, task: saved }
}

export async function cancelPrivateTaskAction(
  ctx: PrivateCopilotActionContext,
  args: { conversationId: ConversationId; taskId: string; reason?: string }
): Promise<PrivateCopilotMutationResult<{ canceled: boolean }>> {
  const task = ctx.store.getTask(args.conversationId, args.taskId)
  if (!task) {
    return { ok: false, error: 'Private task not found.' }
  }
  if (task.status === 'canceled' || task.status === 'done') {
    return { ok: true, canceled: false }
  }
  const reason = args.reason?.trim() || 'Canceled by owner.'
  const chatId = privateCopilotChatId(args.conversationId)
  await ctx.privateItems
    .cancel(
      { accountId: ctx.accountId, conversationId: args.conversationId },
      task.botItemUid,
      reason,
      { kind: 'bot', botId: task.targetBotId, chatId }
    )
    .catch(() => undefined)
  if (task.delegatedSessionId) {
    await ctx.delegatePort.cancelSession?.(task.delegatedSessionId).catch(() => undefined)
  }
  ctx.store.updateTaskStatus(
    args.conversationId,
    task.id,
    { status: 'canceled', progressNote: reason },
    ctx.now()
  )
  ctx.emit(args.conversationId)
  return { ok: true, canceled: true }
}
