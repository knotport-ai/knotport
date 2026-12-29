// What each bot's sidebar row counts as new. A bot whose suggestions go to a briefing shows none of
// its own; the Superagent shows everything its briefings still ask, so each is counted once.
import { goalRollupSuperagent, goalRollupTarget } from '../../../shared/bots/bot-goal-rollup'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { upNextUnseenByBot } from '../bot-look-around-seen'

export type UpNextCounts = {
  unseen: Record<string, number>
  /** The part of a Superagent's count that is proposals in its briefings. */
  briefed: Record<string, number>
}

export async function upNextCounts(runtime: KnotportRuntimeService): Promise<UpNextCounts> {
  const bots = runtime.bots.list()
  const unseen = upNextUnseenByBot(runtime.lookAround, bots, Date.now())
  const superagent = goalRollupSuperagent(bots)
  if (!superagent) {
    return { unseen, briefed: {} }
  }
  try {
    const [mirroring, waiting] = await Promise.all([
      runtime.goals.mirroringBots(),
      runtime.goals.briefedWaiting(superagent.id)
    ])
    const own = Object.fromEntries(
      Object.entries(unseen).filter(([botId]) => {
        const bot = bots.find(({ id }) => id === botId)
        return !bot || !mirroring.includes(botId) || goalRollupTarget(bot, bots) === null
      })
    )
    return waiting === 0
      ? { unseen: own, briefed: {} }
      : {
          unseen: { ...own, [superagent.id]: (own[superagent.id] ?? 0) + waiting },
          briefed: { [superagent.id]: waiting }
        }
  } catch (error) {
    console.warn('[goals] briefed proposals could not be counted', error)
    return { unseen, briefed: {} }
  }
}
