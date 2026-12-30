import { botItemEventId } from '../../../../shared/bots/bot-items'
import { SHARE_BY_BOT } from '../../../../shared/bots/bot-share-rpc-methods'
import type {
  SharedTaskAnswerResult,
  SharedTaskLinkTarget
} from '../../../../shared/bots/shared-task-approval'
import {
  BotItemsOwnerAnswerSharedQuestion,
  BotItemsOwnerResolveLinks,
  BotItemsOwnerSharedRequests
} from '../../../../shared/rpc-contract/bots-items-params'
import { BotFailureError } from '../../../../shared/bots/bot-failure-copy'
import { BotItemError } from '../../../bots/bot-item-error'
import type { SharedQuestionAnswer } from '../../../bots/bot-item-owner-comments'
import type { BotItemsRemote } from '../../../bots/bot-items-ops'
import { dismissBotItemQuestionNotice } from '../../../bots/bot-item-question-notice'
import { actingTeammateOf } from '../../../bots/team-share/bot-share-chats'
import { peekContextAdapterRuntime } from '../../../context-adapters/context-adapter-runtime'
import { approvalOwnerView } from '../../../context-adapters/write-approval-owner-view'
import { defineMethod, InvalidArgumentError } from '../core'
import { ownerActor } from './bots-items-owner-person'
import { peopleItemsAccess } from './bots-items-people'
import { saysYes, yesOnItem } from './bots-items-proposal-yes'
import {
  isLocalOwnerBot,
  isLocalOwnerLinkBot,
  assertVerifiedLocalOwner,
  listSharedTaskViews
} from './shared-task-views'
export { assertVerifiedLocalOwner, listSharedTaskViews } from './shared-task-views'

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
    const bots = context.runtime.bots.list()
    const approvals = (peekContextAdapterRuntime()?.approvalQueue.listPendingApprovals() ?? []).map(
      (request) => approvalOwnerView(request, bots)
    )
    return { tasks, approvals }
  }
})

/** What an answer is, before anything is written. Only one that was read is ever written: a yes that could
 *  not be told from other words would start work with none of a yes's checks. */
type AnswerRoute =
  | { kind: 'already-answered'; eventId: number | null }
  | { kind: 'normal-answer' }
  | { kind: 'proposal-yes'; words: { text: string; questionLine?: number } }
  | { kind: 'read-failed'; why: BotFailureError }

async function routeOf(
  store: BotItemsRemote,
  uid: string,
  input: SharedQuestionAnswer
): Promise<AnswerRoute> {
  try {
    const read = await store.readSharedAnswer(uid, input)
    if (read.kind === 'already_answered') {
      return { kind: 'already-answered', eventId: read.eventId }
    }
    const { kind: _kind, ...words } = read
    return saysYes(words.text) ? { kind: 'proposal-yes', words } : { kind: 'normal-answer' }
  } catch (error) {
    if (error instanceof BotItemError && error.code !== 'items_unavailable') {
      // What is wrong with the answer itself.
      throw error
    }
    console.warn('[bots] items: a shared question could not be read', error)
    return { kind: 'read-failed', why: new BotFailureError('proposalItemsUnread') }
  }
}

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
    const input = {
      expectedBotId: originBot.id,
      event: params.event,
      line: params.line,
      option: params.option,
      text: params.text,
      requestId: params.requestId
    }
    const route = await routeOf(store, existing.uid, input)
    if (route.kind === 'read-failed') {
      throw route.why
    }
    if (route.kind === 'already-answered') {
      return {
        status: 'already_answered',
        eventId: route.eventId === null ? null : botItemEventId(route.eventId)
      }
    }
    const yes =
      route.kind === 'proposal-yes'
        ? await yesOnItem(runtime, existing.uid, {
            ...route.words,
            by: actor,
            requestId: params.requestId,
            questionEventId: params.event,
            confirmBeside: params.confirmBeside
          })
        : null
    if (yes?.why) {
      runtime.botItems.changed([existing])
      throw yes.why
    }
    const outcome = yes
      ? { status: 'answered' as const, eventId: yes.eventId }
      : await store.answerSharedQuestion(existing.uid, input, actor)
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
