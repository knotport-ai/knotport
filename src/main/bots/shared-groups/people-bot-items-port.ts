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
    comment: async (uid, text, actor) => {
      const { scope, host, store } = storeFor(uid)
      const outcome = await store.comment(uid, text, actor)
      host.people.changed(scope, [{ uid, ownerBotId: actor.botId }])
      return outcome
    },
    close: async (uid, to, note, actor, actsFor) => {
      const { scope, host, store } = storeFor(uid)
      // A shared group's task settles through its own approvals, not the owner's item acceptance.
      const outcome = await store.close(uid, to, note, actor, actsFor, Date.now(), {
        ownerGate: false
      })
      activeItems.delete(uid)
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
    getItemNumber: async (uid) => (await activeItems.get(uid)?.store.get(uid))?.number ?? null,
    watchOwnerResponse: ({ itemUid, afterEventId, onResponse }) => {
      const access = activeItems.get(itemUid)
      if (!access) {
        return () => {}
      }
      let live = true
      const stop = access.host.people.ownerWatch.onChanged((uids) => {
        if (!live || !uids.includes(itemUid)) {
          return
        }
        void Promise.all([
          access.store.events(itemUid, afterEventId ?? 0, 20),
          access.store.get(itemUid)
        ])
          .then(([events, record]) => {
            if (!live) {
              return
            }
            const reply = events.find(
              (event) =>
                event.actor.kind === 'owner' &&
                event.kind === 'commented' &&
                typeof event.data.text === 'string' &&
                event.data.text.trim()
            )
            if (reply) {
              live = false
              void access.store.markMailSent([reply.id]).catch(() => undefined)
              onResponse({ text: String(reply.data.text) })
            } else if (
              record?.status === 'canceled' ||
              // Dismissed, the request takes no answer: it ends as a canceled one does.
              events.some(
                (event) => event.actor.kind === 'owner' && event.data.cause === 'dismissed'
              )
            ) {
              live = false
              onResponse({ canceled: true })
            }
          })
          .catch(() => undefined)
      })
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
