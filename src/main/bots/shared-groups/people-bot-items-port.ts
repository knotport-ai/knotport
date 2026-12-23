import { isOpenBotItemStatus } from '../../../shared/bots/bot-items'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { BotItemError } from '../bot-item-error'
import type { BotItemsRemote } from '../bot-items-ops'
import type { BotItemsPeopleScope } from '../bot-items-people-scope'
import type { BotItemsHost } from '../bot-items-runtime'
import type { DiscussionLedgerPort } from '../discussions/discussion-ports'
import type { SharedGroupBotItemsPort } from './shared-group-bot-item-projector'

type ScopedStore = { scope: BotItemsPeopleScope; host: BotItemsHost; store: BotItemsRemote }

export function createRuntimeBotItemsPort(
  getRuntime: () => KnotportRuntimeService | null
): SharedGroupBotItemsPort {
  const activeItems = new Map<string, ScopedStore>()
  const closedItems = new Set<string>()
  const scopedStore = (scope: BotItemsPeopleScope): ScopedStore => {
    const host = getRuntime()?.botItems
    if (!host) {
      throw new Error('Knotport runtime unavailable')
    }
    return { scope, host, store: host.people.store(scope) }
  }
  const storeFor = (uid: string): ScopedStore => {
    const access = activeItems.get(uid)
    if (!access) {
      throw new BotItemError('not_found', 'No such item.')
    }
    return access
  }
  return {
    add: async (input, actor, scope) => {
      const access = scopedStore(scope)
      const outcome = await access.store.add(input, actor)
      activeItems.set(outcome.uid, access)
      access.host.people.changed(scope, [{ uid: outcome.uid, ownerBotId: actor.botId }])
      return outcome
    },
    set: async (uid, changes, actor) => {
      const { scope, host, store } = storeFor(uid)
      const outcome = await store.set(uid, changes, actor)
      host.people.changed(scope, [{ uid, ownerBotId: actor.botId }])
      return outcome
    },
    adoptLineage: async (uid, lineage, scope) => {
      const { host, store } = scopedStore(scope)
      const item = (await store.adoptLineage(uid, lineage)) ? await store.get(uid) : null
      if (item) {
        host.people.changed(scope, [item])
      }
    },
    comment: async (uid, text, actor) => {
      const { scope, host, store } = storeFor(uid)
      const outcome = await store.comment(uid, text, actor)
      host.people.changed(scope, [{ uid, ownerBotId: actor.botId }])
      return outcome
    },
    close: async (uid, to, note, actor, actsFor) => {
      const access = activeItems.get(uid)
      // The run that did the work closed it; the server's news of the same end has nothing to add.
      if (!access && closedItems.has(uid)) {
        return { uid, eventId: null }
      }
      const { scope, host, store } = access ?? storeFor(uid)
      // A shared group's task settles through its own approvals, not the owner's item acceptance.
      const outcome = await store.close(uid, to, note, actor, actsFor, Date.now(), {
        ownerGate: false
      })
      activeItems.delete(uid)
      closedItems.add(uid)
      host.people.changed(scope, [{ uid, ownerBotId: actor.botId }])
      return outcome
    },
    findByLink: async (kind, ref, ownerBotId, scope) => {
      const access = scopedStore(scope)
      for (const uid of await access.store.itemsLinking(kind, [ref])) {
        const record = await access.store.get(uid)
        if (record?.ownerBotId === ownerBotId) {
          activeItems.set(uid, access)
          return uid
        }
      }
      return null
    },
    findRunItem: async (runId, ownerBotId, scope) => {
      const access = scopedStore(scope)
      const record = await access.store.get(runId)
      if (record?.ownerBotId !== ownerBotId) {
        return null
      }
      const open = isOpenBotItemStatus(record.status)
      if (open) {
        activeItems.set(runId, access)
      }
      return { uid: runId, open }
    },
    getItemNumber: async (uid) => (await activeItems.get(uid)?.store.get(uid))?.number ?? null,
    watchOwnerResponse: ({ itemUid, afterEventId, onResponse }) => {
      const access = activeItems.get(itemUid)
      if (!access) {
        return () => {}
      }
      let live = true
      const check = (): void => {
        void Promise.all([
          access.store.events(itemUid, afterEventId ?? 0, 20),
          access.store.get(itemUid)
        ])
          .then(([events, record]) => {
            if (!live) {
              return
            }
            if (
              record?.status === 'canceled' ||
              // Dismissed, the request takes no answer: it ends as a canceled one does. Read before any
              // reply, so a closed request is neither approved nor asked again.
              events.some(
                (event) => event.actor.kind === 'owner' && event.data.cause === 'dismissed'
              )
            ) {
              live = false
              onResponse({ canceled: true })
              return
            }
            const reply = events.find(
              (event) =>
                event.actor.kind === 'owner' &&
                event.kind === 'commented' &&
                // A plain comment answers no question.
                event.data.plain !== true &&
                typeof event.data.text === 'string'
            )
            if (reply) {
              live = false
              void access.store.markMailSent([reply.id]).catch(() => undefined)
              onResponse({ eventId: reply.id, text: String(reply.data.text) })
            }
          })
          .catch(() => undefined)
      }
      const stop = access.host.people.ownerWatch.onChanged((uids) => {
        if (live && uids.includes(itemUid)) {
          check()
        }
      })
      // A reply can land before the watch starts, as one does while the owner is being asked again.
      if (afterEventId != null) {
        check()
      }
      return () => {
        live = false
        stop()
      }
    }
  }
}

/** The local record of what a bot did for its discussions, in the same file as the Items about them. */
export function createRuntimeDiscussionLedger(
  getRuntime: () => KnotportRuntimeService | null
): DiscussionLedgerPort {
  const storeOf = (scope: BotItemsPeopleScope): BotItemsRemote => {
    const host = getRuntime()?.botItems
    if (!host) {
      throw new Error('Knotport runtime unavailable')
    }
    return host.people.store(scope)
  }
  return {
    read: async (scope, key) => storeOf(scope).discussionLedger(key),
    add: async (scope, key, record) => storeOf(scope).discussionLedgerAdd(key, record)
  }
}
