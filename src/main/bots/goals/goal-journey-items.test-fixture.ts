// The items of a journey's host as the app keeps them: the real items host over the journey's own file, and
// the real mail, which is stored for a bot's chat and wakes it there.
import type { Bot } from '../../../shared/bot-types'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { OrchestrationDb } from '../../runtime/orchestration/db/orchestration-db'
import { sendBotItemMail } from '../../runtime/rpc/methods/bots-items-mail'
import { BotItemsHost, type BotItemsHostDeps } from '../bot-items-runtime'
import { BOT_ITEMS_OPS, callBotItemsOp, type BotItemsRemote } from '../bot-items-ops'
import type { BotItemMail } from '../bot-items-schema'
import type { BotItemsStore } from '../bot-items-store'

export type JourneyItems = {
  host: BotItemsHost
  remote: BotItemsRemote
  /** The messages of its bots' chats. */
  orchestration: OrchestrationDb
  /** Item mail its bot was woken with, each a turn of its own. */
  mail: BotItemMail[]
  /** What the runtime does when a message is there for a chat. */
  arrived: (to: string) => void
  /** Whether the item shows its bot on it. */
  handled: (uid: string) => boolean
  close: () => void
}

export function openJourneyItems(
  items: BotItemsStore,
  bots: readonly Bot[],
  runtime: () => KnotportRuntimeService
): JourneyItems {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: one async function per listed op, which is what BotItemsRemote is.
  const remote = Object.fromEntries(
    BOT_ITEMS_OPS.map((op) => [
      op,
      // A structured clone, as the worker boundary makes.
      async (...args: unknown[]) => structuredClone(callBotItemsOp(items, op, args))
    ])
  ) as unknown as BotItemsRemote
  const orchestration = new OrchestrationDb(':memory:')
  const mail: BotItemMail[] = []
  let sending: BotItemMail | null = null
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the host's SQL runs through `items` alone.
  const db = { items: () => remote, dispose: () => {} } as unknown as BotItemsHostDeps['db']
  const host = new BotItemsHost({
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: items link no worker here, so only the database is read.
    workRuntime: { getOrchestrationDb: () => orchestration } as BotItemsHostDeps['workRuntime'],
    db,
    bots: () => bots.map((bot) => ({ ...bot })),
    githubCache: () => ({ pr: {}, issue: {} }),
    automations: () => [],
    chatTitle: () => null,
    chatExists: () => true,
    chatRoot: (id) => id,
    threadChats: () => [],
    automationRunChats: () => [],
    notify: () => {},
    // One mail at a time, so what arrives meanwhile is this one.
    sendMail: async (owed) => {
      sending = owed
      try {
        return await sendBotItemMail(runtime(), owed)
      } finally {
        sending = null
      }
    }
  })
  // Its file is there from the start.
  host.store(false)
  return {
    host,
    remote,
    orchestration,
    mail,
    arrived: (to) => {
      if (!sending || to !== `knotport_session_id:home-${sending.ownerBotId}`) {
        throw new Error(`${to} was woken for nothing that was sent`)
      }
      mail.push(sending)
    },
    handled: (uid) => host.handling.of(items.get(uid)!, bots) !== undefined,
    close: () => {
      host.dispose()
      orchestration.close()
    }
  }
}
