import { createHash } from 'node:crypto'
import { BoundedMap } from '../../../../shared/collections/bounded-map'
import type { BotItemMail, BotItemRecord } from '../../../bots/bot-items-schema'
import { rememberAdmittedOwnerMail } from '../../../security/ordinary-owner-mail'
import { currentOrdinaryOwnerAuthority } from '../../../security/ordinary-owner-authority'
import type { KnotportRuntimeService } from '../../knotport-runtime'
import { pinOwnerEndpoint } from './orchestration/messaging/bot-request-owner'

type Reply = {
  uid: string
  bot: string
  chat: string
  digest: string
  started: number
  current: () => boolean
}

const replies = new WeakMap<object, BoundedMap<number, Reply>>()
const digest = (text: string) => createHash('sha256').update(text).digest('hex')

// The outbox also carries teammate comments, automation and passive status updates.
// Only the authenticated panel write can supply a proof for its exact committed event.
export function rememberOwnerReply(
  store: object,
  id: number,
  item: BotItemRecord,
  text: string,
  started: number,
  current: () => boolean
) {
  if (item.actsForAccounts != null || !current()) {
    return
  }
  let cache = replies.get(store)
  if (!cache) {
    cache = new BoundedMap({ maxEntries: 512 })
    replies.set(store, cache)
  }
  cache.set(id, {
    uid: item.uid,
    bot: item.ownerBotId,
    chat: item.chatId,
    digest: digest(text),
    started,
    current
  })
}

export function takeOwnerReply(store: object, owed: BotItemMail) {
  const cache = replies.get(store)
  const comment = owed.changes.find(({ event }) => event.kind === 'commented')?.event
  if (!cache || !comment) {
    return
  }
  const proof = cache.peek(comment.id)
  cache.delete(comment.id)
  if (
    !proof ||
    proof.bot !== owed.ownerBotId ||
    proof.chat !== owed.chatId ||
    comment.createdAt < proof.started ||
    Date.now() - proof.started > 60_000 ||
    typeof comment.data.text !== 'string' ||
    digest(comment.data.text) !== proof.digest ||
    !owed.changes.every(
      ({ event, item }) =>
        event.actor.kind === 'owner' &&
        !event.actor.person &&
        event.actor.device ===
          (comment.actor.kind === 'owner' ? comment.actor.device : undefined) &&
        event.itemUid === proof.uid &&
        item.uid === proof.uid &&
        item.ownerBotId === proof.bot &&
        item.chatId === proof.chat &&
        item.actsForAccounts == null &&
        event.createdAt === comment.createdAt &&
        !event.data.askedInConversation &&
        (event.id === comment.id || event.kind === 'status' || event.kind === 'unsnoozed')
    ) ||
    !proof.current()
  ) {
    return
  }
  return proof.current
}

export function bindOwnerReply(
  runtime: KnotportRuntimeService,
  owed: BotItemMail,
  sessionId: string,
  id: string
) {
  const store = runtime.botItems.openedStore?.()
  const proof = store && takeOwnerReply(store, owed)
  if (!proof) {
    return
  }
  const db = runtime.getOrchestrationDb()
  const row = db.getMessageById(id)
  if (!row) {
    return
  }
  const endpoint = pinOwnerEndpoint(runtime, sessionId, owed.ownerBotId, () => true)
  rememberAdmittedOwnerMail(db, row, sessionId, () =>
    currentOrdinaryOwnerAuthority(
      sessionId,
      () =>
        runtime.bots.enabled() && runtime.botItems.openedStore() === store && proof() && endpoint()
    )
  )
}
