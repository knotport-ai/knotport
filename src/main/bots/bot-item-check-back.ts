// Knotport checking back on open items nothing will move: a Waiting item with nothing set to wake its
// bot, or an In progress one with nothing running, gets a line that wakes the bot on a widening
// schedule, whatever the bot's agent. Pure: the store finds the candidates and the runtime sends.
import type { BotItem } from '../../shared/bots/bot-items'
import { botItemMovesOnItsOwn } from '../../shared/bots/bot-item-wake'
export { botItemMovesOnItsOwn } from '../../shared/bots/bot-item-wake'

/** The `why` of Knotport's check-back lines, which never count as the item moving. */
export const BOT_ITEM_CHECK_BACK = 'check_back'

/** The `why` of Knotport's lines on a watched pull request that moved. */
export const BOT_ITEM_PR_WATCH = 'pr_watch'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

/** How long after the item last moved each check-back is due, first to last; none after the last. */
export const BOT_ITEM_CHECK_BACKS = {
  waiting: [4 * HOUR, 24 * HOUR, 72 * HOUR],
  working: [30 * MINUTE, 4 * HOUR, 24 * HOUR]
} as const

/** The earliest any check-back is due, which bounds the store's read. */
export const BOT_ITEM_CHECK_BACK_IDLE_MS = 30 * MINUTE

/** How often Knotport looks for items due one. */
export const BOT_ITEM_CHECK_BACK_TICK_MS = 15 * MINUTE

export type BotItemCheckBackCandidate = {
  uid: string
  number: number
  ownerBotId: string
  chatId: string
  status: 'waiting' | 'working'
  /** When the item last moved, Knotport's check-backs aside. */
  activeAt: number
  /** Check-backs since then. */
  checkBacks: number
}

/** Whether the candidate's next check-back is due now. */
export function botItemCheckBackDue(candidate: BotItemCheckBackCandidate, now: number): boolean {
  const after = BOT_ITEM_CHECK_BACKS[candidate.status][candidate.checkBacks]
  return after !== undefined && now - candidate.activeAt >= after
}

function idleWords(ms: number): string {
  const hours = Math.floor(ms / HOUR)
  if (hours >= 48) {
    return `${Math.floor(hours / 24)} days`
  }
  return hours >= 1 ? `${hours}h` : `${Math.max(1, Math.floor(ms / MINUTE))} minutes`
}

/** The check-back line for an item due one that nothing else will move; null otherwise. */
export function botItemCheckBackText(
  candidate: BotItemCheckBackCandidate,
  item: Pick<BotItem, 'links' | 'status'>,
  now: number
): string | null {
  if (item.status !== candidate.status || botItemMovesOnItsOwn(item)) {
    return null
  }
  if (!botItemCheckBackDue(candidate, now)) {
    return null
  }
  const n = candidate.number
  const idle = idleWords(now - candidate.activeAt)
  return candidate.status === 'waiting'
    ? `Checking back: item ${n} has been Waiting ${idle} with nothing set to wake you for it. Check what it waits on now. If that came, move it on or deliver it; if it waits on your owner, ask on the item as Needs you; otherwise set a wake (\`automations watch-pr --item ${n}\` or \`automations create --item ${n} --once --by <time>\`).`
    : `Checking back: item ${n} has been In progress ${idle} with nothing running for it. Reversible local work needs no leave: start it now, deliver it if it is finished, set Waiting with a wake, or ask on the item as Needs you only at a real gate.`
}
