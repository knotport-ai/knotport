// The check-back ticker on the host's minute tick: every quarter hour, open items nothing will move get
// Knotport's check-back line, whose mail wakes their bot in the item's chat while that chat is open in a
// tab (Home Chat once it is closed, unreachable or only running in the background), so a stalled item is
// picked up again without the owner asking.
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import {
  BOT_ITEM_CHECK_BACK_IDLE_MS,
  BOT_ITEM_CHECK_BACK_TICK_MS,
  botItemCheckBackDue,
  botItemCheckBackText
} from './bot-item-check-back'

const lastTicks = new WeakMap<object, number>()
const running = new WeakSet<object>()

/** Checks back on the items due one, at most once per tick window; never opens a closed store. */
export async function tickBotItemCheckBacks(
  runtime: Pick<KnotportRuntimeService, 'botItems' | 'bots'>,
  now = Date.now()
): Promise<number> {
  const last = lastTicks.get(runtime)
  if (running.has(runtime) || (last !== undefined && now - last < BOT_ITEM_CHECK_BACK_TICK_MS)) {
    return 0
  }
  if (!runtime.bots.enabled()) {
    return 0
  }
  const store = runtime.botItems.openedStore()
  if (!store) {
    return 0
  }
  running.add(runtime)
  lastTicks.set(runtime, now)
  try {
    const bots = new Set(runtime.bots.list().map((bot) => bot.id))
    const due = (await store.checkBackCandidates(now, BOT_ITEM_CHECK_BACK_IDLE_MS)).filter(
      (candidate) => bots.has(candidate.ownerBotId) && botItemCheckBackDue(candidate, now)
    )
    if (due.length === 0) {
      return 0
    }
    const records = (await Promise.all(due.map((candidate) => store.get(candidate.uid)))).flatMap(
      (record) => (record ? [record] : [])
    )
    const views = new Map((await runtime.botItems.views(records)).map((view) => [view.uid, view]))
    let sent = 0
    for (const candidate of due) {
      const view = views.get(candidate.uid)
      const text = view ? botItemCheckBackText(candidate, view, now) : null
      // Written only while the item still stands as read: a move meanwhile (to Waiting, say) owes none.
      const written = text ? await store.checkBack(candidate.uid, text, now, candidate) : null
      if (written && written.eventId !== null) {
        sent += 1
      }
    }
    if (sent > 0) {
      runtime.botItems.changed(records)
      await runtime.botItems.sendOwedMail()
    }
    return sent
  } finally {
    running.delete(runtime)
  }
}
