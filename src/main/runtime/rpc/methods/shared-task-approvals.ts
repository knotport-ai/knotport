import { parseKnotportSessionAddress } from '../../../../shared/agent-session/identity/knotport-session-address'
import type { Bot } from '../../../../shared/bot-types'
import { botOfHomeWorkspace } from '../../../../shared/bots/bot-homes'
import type { BotRequestAsker } from '../../../../shared/bots/bot-acts-for'
import { botItemEventId } from '../../../../shared/bots/bot-items'
import { SHARE_BY_BOT } from '../../../../shared/bots/bot-share-rpc-methods'
import type {
  SharedTaskAnswerResult,
  SharedTaskLinkTarget,
  SharedTaskView
} from '../../../../shared/bots/shared-task-approval'
import {
  BotItemsOwnerAnswerSharedQuestion,
  BotItemsOwnerResolveLinks,
  BotItemsOwnerSharedRequests
} from '../../../../shared/rpc-contract/bots-items-params'
import { dismissBotItemQuestionNotice } from '../../../bots/bot-item-question-notice'
import type { SharedTaskHandoffSeed } from '../../../bots/shared-task-question'
import { actingTeammateOf } from '../../../bots/team-share/bot-share-chats'
import { peekContextAdapterRuntime } from '../../../context-adapters/context-adapter-runtime'
import { readAgentSessionRecordStore } from '../../orchestration/addressing/session-lineage/structured-session-lineage'
import type { KnotportRuntimeService } from '../../knotport-runtime'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import { ownerOnly } from './bots-caller-gates'
import { ownerActor } from './bots-items-owner-person'
import { peopleItemsAccess } from './bots-items-people'

function isLocalOwnerBot(bot: Bot): boolean {
  return bot.hostId === 'local' && !bot.remoteBot && !bot.shareViewer && !bot.paused
}

function isLocalOwnerLinkBot(bot: Bot): boolean {
  return bot.hostId === 'local' && !bot.remoteBot && !bot.shareViewer
}

/** Strictly requires the verified local host owner (never bots, teammates, paired devices, or plugins). */
export function assertVerifiedLocalOwner(ctx: RpcContext, actionLabel: string): void {
  const refusal = `Only the local host owner may ${actionLabel}.`
  ownerOnly(ctx, refusal)
  if (
    (ctx.caller !== undefined && ctx.caller.kind !== 'desktop') ||
    actingTeammateOf(ctx) !== null ||
    ctx.agentPrincipal !== undefined ||
    ctx.agentBrokerChannel === true ||
    ctx.callerScope !== undefined ||
    ctx.pairedDeviceId !== undefined ||
    ctx.plugin !== undefined
  ) {
    throw new InvalidArgumentError(refusal)
  }
}

function isStrictLocalOwnerAskers(askers: unknown): boolean {
  if (!Array.isArray(askers) || askers.length === 0) {
    return false
  }
  return askers.every(
    (entry): entry is BotRequestAsker =>
      typeof entry === 'object' && entry !== null && 'kind' in entry && entry.kind === 'owner'
  )
}

function readLocalOwnerHandoffs(
  runtime: KnotportRuntimeService,
  localBotIds: ReadonlySet<string>
): SharedTaskHandoffSeed[] {
  if (localBotIds.size < 2) {
    return []
  }
  try {
    const db = runtime.getOrchestrationDb()
    const rows = db.db
      .prepare(
        `SELECT r.from_bot_id, r.to_bot_id, r.record, m.from_handle
         FROM bot_requests r
         JOIN messages m ON m.id = r.message_id
         WHERE r.from_bot_id IS NOT NULL
           AND r.to_bot_id IS NOT NULL
           AND r.from_bot_id <> r.to_bot_id
           AND r.from_account_id IS NULL
           AND r.to_account_id IS NULL
           AND r.delegation_id IS NULL
           AND json_valid(r.record)
           AND json_extract(r.record, '$.routedItem') IS NOT NULL
           AND json_extract(r.record, '$.group') IS NULL
         ORDER BY r.created_at DESC
         LIMIT 128`
      )
      .all()
    const seeds: SharedTaskHandoffSeed[] = []
    for (const row of rows) {
      const fromBotId = typeof row.from_bot_id === 'string' ? row.from_bot_id : ''
      const toBotId = typeof row.to_bot_id === 'string' ? row.to_bot_id : ''
      if (!localBotIds.has(fromBotId) || !localBotIds.has(toBotId)) {
        continue
      }
      let askers: unknown
      let originUid = ''
      let mirrorUid: string | undefined
      try {
        const raw: unknown = JSON.parse(String(row.record))
        if (typeof raw !== 'object' || raw === null) {
          continue
        }
        if ('senderItem' in raw && typeof raw.senderItem === 'string' && raw.senderItem) {
          mirrorUid = raw.senderItem
        }
        askers = 'askers' in raw ? raw.askers : undefined
        originUid = 'routedItem' in raw && typeof raw.routedItem === 'string' ? raw.routedItem : ''
      } catch {
        continue
      }
      if (!isStrictLocalOwnerAskers(askers) || !originUid) {
        continue
      }
      const fromHandle = typeof row.from_handle === 'string' ? row.from_handle : ''
      const fromSession = parseKnotportSessionAddress(fromHandle)
      if (!fromSession) {
        continue
      }
      const mirrorChatId = runtime.botItems.chatRootOf(fromSession)
      seeds.push({
        originUid,
        mirrorBotId: fromBotId,
        ...(mirrorUid ? { mirrorUid } : {}),
        mirrorChatId
      })
    }
    return seeds
  } catch {
    return []
  }
}

function resolveCoordinatorChat(
  runtime: KnotportRuntimeService,
  sessionId: string | undefined,
  localBots: readonly Bot[]
): { botId: string; chatId: string } | undefined {
  if (!sessionId) {
    return undefined
  }
  const chatId = runtime.botItems.chatRootOf(sessionId)
  const record = readAgentSessionRecordStore()?.getRecord(sessionId)
  const bot =
    localBots.find(
      (entry) =>
        entry.chatSessionId === sessionId ||
        (entry.chatSessionId && runtime.botItems.chatRootOf(entry.chatSessionId) === chatId)
    ) ?? botOfHomeWorkspace(localBots, record?.location.workspaceId ?? null)
  return bot ? { botId: bot.id, chatId } : undefined
}

export async function listSharedTaskViews(
  runtime: KnotportRuntimeService,
  options?: { referencedNumbers?: readonly number[]; sessionId?: string }
): Promise<SharedTaskView[]> {
  const store = runtime.botItems.openedStore()
  const bots = runtime.bots.list().filter(isLocalOwnerBot)
  if (!store || bots.length < 2) {
    return []
  }
  const namesById = new Map(bots.map((bot) => [bot.id, bot.name]))
  const botIdSet = new Set(namesById.keys())
  const handoffs = readLocalOwnerHandoffs(runtime, botIdSet)
  const coordinatorChat = resolveCoordinatorChat(runtime, options?.sessionId, bots)
  const views = await store.sharedTaskViews({
    localOwnerBotIds: [...botIdSet],
    handoffs,
    ...(options?.referencedNumbers?.length ? { referencedNumbers: options.referencedNumbers } : {}),
    ...(coordinatorChat ? { coordinatorChat } : {})
  })
  return views
    .filter((view) => namesById.has(view.origin.botId) && namesById.has(view.mirror.botId))
    .map((view) => ({
      ...view,
      origin: { ...view.origin, name: namesById.get(view.origin.botId)! },
      mirror: {
        ...view.mirror,
        name: namesById.get(view.mirror.botId)!,
        ...(coordinatorChat &&
        options?.sessionId &&
        view.mirror.botId === coordinatorChat.botId &&
        view.mirror.chatId === coordinatorChat.chatId
          ? { sessionId: options.sessionId }
          : {})
      }
    }))
}

export const BOT_ITEMS_OWNER_RESOLVE_LINKS = defineMethod({
  name: 'bots.items.owner.resolveLinks',
  permission: 'workspace',
  share: SHARE_BY_BOT,
  params: BotItemsOwnerResolveLinks,
  handler: async (
    params,
    context
  ): Promise<{ links: Record<string, SharedTaskLinkTarget | null> }> => {
    ownerActor(context)
    const { runtime } = context
    const bots = runtime.bots.list()
    const teammate = actingTeammateOf(context)
    const people =
      params.peopleScope && params.botId
        ? peopleItemsAccess(context, params.peopleScope, params.botId)
        : null
    const store = people?.store ?? runtime.botItems.store()

    const visibleBots = teammate
      ? bots.filter((bot) => bot.id === teammate.botId)
      : people
        ? bots.filter((bot) => bot.id === params.botId)
        : bots.filter(isLocalOwnerLinkBot)
    const namesById = new Map(visibleBots.map((bot) => [bot.id, bot.name]))

    const resolved = await store.resolveTaskLinks(params.numbers, {
      allowedBotIds: [...namesById.keys()],
      ...(teammate ? { teammate: { botId: teammate.botId, accountId: teammate.accountId } } : {})
    })
    people?.assertCurrent()

    const links: Record<string, SharedTaskLinkTarget | null> = {}
    for (const [key, row] of Object.entries(resolved)) {
      if (!row) {
        links[key] = null
        continue
      }
      const ownerBotName = namesById.get(row.ownerBotId)
      if (!ownerBotName) {
        links[key] = null
        continue
      }
      links[key] = { ...row, ownerBotName }
    }
    return { links }
  }
})

export const BOT_ITEMS_OWNER_SHARED_REQUESTS = defineMethod({
  name: 'bots.items.owner.sharedRequests',
  permission: 'workspace',
  share: 'not-shared',
  params: BotItemsOwnerSharedRequests,
  handler: async (params, context) => {
    assertVerifiedLocalOwner(context, 'view shared bot task requests')
    context.runtime.bots.assertEnabled()
    // Ensure store is open when a profile already has items so mirrors survive restarts.
    await context.runtime.botItems.existingStore()
    const tasks = await listSharedTaskViews(context.runtime, {
      referencedNumbers: params.referencedNumbers,
      sessionId: params.sessionId
    })
    const approvals = peekContextAdapterRuntime()?.approvalQueue.listPendingApprovals() ?? []
    return { tasks, approvals }
  }
})

export const BOT_ITEMS_OWNER_ANSWER_SHARED_QUESTION = defineMethod({
  name: 'bots.items.owner.answerSharedQuestion',
  permission: 'workspace',
  share: 'not-shared',
  params: BotItemsOwnerAnswerSharedQuestion,
  handler: async (params, context): Promise<SharedTaskAnswerResult> => {
    assertVerifiedLocalOwner(context, 'answer shared bot task questions')
    context.runtime.bots.assertEnabled()
    const { runtime } = context
    const store = runtime.botItems.store()
    const existing = await store.get(params.itemUid)
    if (!existing) {
      throw new InvalidArgumentError('This task is no longer available.')
    }
    const originBot = runtime.bots.list().find((bot) => bot.id === existing.ownerBotId)
    if (!originBot || !isLocalOwnerBot(originBot)) {
      throw new InvalidArgumentError('This task is not available for shared answers.')
    }
    const actor = ownerActor(context)
    const outcome = await store.answerSharedQuestion(
      existing.uid,
      {
        expectedBotId: originBot.id,
        event: params.event,
        line: params.line,
        option: params.option,
        text: params.text,
        requestId: params.requestId
      },
      actor
    )
    if (outcome.status === 'already_answered') {
      return {
        status: 'already_answered',
        eventId: outcome.eventId === null ? null : botItemEventId(outcome.eventId)
      }
    }
    dismissBotItemQuestionNotice(existing.uid, botItemEventId(params.event), (notificationId) =>
      runtime.dismissMobileNotification?.(notificationId)
    )
    // Notify the originating task and any mirroring coordinator tasks so every surface syncs immediately.
    const views = await listSharedTaskViews(runtime).catch(() => [])
    const changedItems: { uid: string; ownerBotId: string }[] = [
      { uid: existing.uid, ownerBotId: existing.ownerBotId }
    ]
    for (const view of views) {
      if (view.origin.uid === existing.uid && view.mirror.uid) {
        changedItems.push({ uid: view.mirror.uid, ownerBotId: view.mirror.botId })
      }
    }
    runtime.botItems.changed(changedItems)
    // Wake the requesting specialist directly with the verified owner answer (zero relay).
    void runtime.botItems
      .sendOwedMail()
      .catch((error: unknown) =>
        console.warn('[bots] items: mailing a shared answer failed', error)
      )
    return {
      status: 'answered',
      eventId: outcome.eventId === null ? null : botItemEventId(outcome.eventId)
    }
  }
})

export const SHARED_TASK_APPROVAL_METHODS = [
  BOT_ITEMS_OWNER_RESOLVE_LINKS,
  BOT_ITEMS_OWNER_SHARED_REQUESTS,
  BOT_ITEMS_OWNER_ANSWER_SHARED_QUESTION
] as const
