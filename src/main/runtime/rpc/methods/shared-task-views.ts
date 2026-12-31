import { parseKnotportSessionAddress } from '../../../../shared/agent-session/identity/knotport-session-address'
import type { Bot } from '../../../../shared/bot-types'
import { botOfHomeWorkspace } from '../../../../shared/bots/bot-homes'
import type { BotRequestAsker } from '../../../../shared/bots/bot-acts-for'
import type { SharedTaskView } from '../../../../shared/bots/shared-task-approval'
import type { SharedTaskHandoffSeed } from '../../../bots/shared-task-question'
import { actingTeammateOf } from '../../../bots/team-share/bot-share-chats'
import { readAgentSessionRecordStore } from '../../orchestration/addressing/session-lineage/structured-session-lineage'
import type { KnotportRuntimeService } from '../../knotport-runtime'
import { InvalidArgumentError, type RpcContext } from '../core'
import { ownerOnly } from './bots-caller-gates'

export function isLocalOwnerBot(bot: Bot): boolean {
  return bot.hostId === 'local' && !bot.remoteBot && !bot.shareViewer && !bot.paused
}

export function isLocalOwnerLinkBot(bot: Bot): boolean {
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

/** A phone paired straight to this host, as its transport proved it: never one relayed by another
 *  computer, the CLI on a phone's pairing or a teammate's share. */
function isVerifiedOwnPhone(ctx: RpcContext): boolean {
  const { caller, callerScope } = ctx
  return (
    caller?.kind === 'paired-device' &&
    caller.agent !== true &&
    caller.deviceId === ctx.pairedDeviceId &&
    ctx.clientKind === 'mobile' &&
    callerScope?.kind === 'mobile' &&
    !callerScope.delegated &&
    ctx.pairedDeviceParentId === undefined &&
    ctx.agentPrincipal === undefined &&
    ctx.agentBrokerChannel !== true &&
    ctx.plugin === undefined
  )
}

/** For reads only: the verified local host owner, or the owner's own paired phone. An unidentified
 *  caller is refused. */
export function assertVerifiedLocalOwnerOrOwnPhone(ctx: RpcContext, actionLabel: string): void {
  if (isVerifiedOwnPhone(ctx)) {
    return
  }
  assertVerifiedLocalOwner(ctx, actionLabel)
  if (ctx.caller === undefined) {
    throw new InvalidArgumentError(`Only the local host owner may ${actionLabel}.`)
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

/** The newest items one of the owner's bots here handed over to another. */
export function readLocalOwnerHandoffs(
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
  const botsById = new Map(bots.map((bot) => [bot.id, bot]))
  const botIdSet = new Set(botsById.keys())
  const handoffs = readLocalOwnerHandoffs(runtime, botIdSet)
  const coordinatorChat = resolveCoordinatorChat(runtime, options?.sessionId, bots)
  const views = await store.sharedTaskViews({
    localOwnerBotIds: [...botIdSet],
    handoffs,
    ...(options?.referencedNumbers?.length ? { referencedNumbers: options.referencedNumbers } : {}),
    ...(coordinatorChat ? { coordinatorChat } : {})
  })
  return views
    .filter((view) => botsById.has(view.origin.botId) && botsById.has(view.mirror.botId))
    .map((view) => ({
      ...view,
      origin: {
        ...view.origin,
        name: botsById.get(view.origin.botId)!.name,
        avatar: botsById.get(view.origin.botId)!.avatar
      },
      mirror: {
        ...view.mirror,
        name: botsById.get(view.mirror.botId)!.name,
        ...(coordinatorChat &&
        options?.sessionId &&
        view.mirror.botId === coordinatorChat.botId &&
        view.mirror.chatId === coordinatorChat.chatId
          ? { sessionId: options.sessionId }
          : {})
      }
    }))
}
