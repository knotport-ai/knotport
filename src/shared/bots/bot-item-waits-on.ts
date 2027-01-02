// What kind of thing a Waiting item waits on, as the bot that set it says: never read out of its note.
// The owner is no kind: what waits on their word is Needs you, where they see it.

export const BOT_ITEM_WAITS_ON = ['person', 'event', 'dependency', 'time'] as const
export type BotItemWaitsOn = (typeof BOT_ITEM_WAITS_ON)[number]

/** The refusal of any other kind, the owner included. */
export const BOT_ITEM_WAITS_ON_REFUSED =
  "--waits-on takes person (someone other than your owner), event (CI, a deploy, a service), dependency (other work) or time. Waiting on your owner is not Waiting: ask with --status needs-you --intent decision|verify --ask '<question>'."

/** A stored or sent kind; null when absent or from a build that knows others. */
export function parseBotItemWaitsOn(value: unknown): BotItemWaitsOn | null {
  return BOT_ITEM_WAITS_ON.find((kind) => kind === value) ?? null
}
