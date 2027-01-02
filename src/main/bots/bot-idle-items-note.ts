// The note on In progress items nothing runs for, and on reviews and dismissals waiting on the owning
// bot: said apart from the live-work section, once per item state, so another item's change never
// repeats it.
import type { BotItemInChat, BotTurnNote } from './bot-active-work'

const IDLE_MEMO_MAX = 500

/** The note on idle items this chat hasn't heard of in their current state; null when none. `memo`
 *  holds, per chat, each idle item's state last said, recorded only once the note is delivered. */
export function botIdleItemsNote(
  memo: Map<string, Map<number, string>>,
  sessionId: string,
  idle: readonly BotItemInChat[],
  sessionForChat: (chatId: string) => string | null
): BotTurnNote | null {
  const own = idle.filter((item) => sessionForChat(item.chatId) === sessionId)
  const said = memo.get(sessionId) ?? new Map<number, string>()
  // Delivery is not resolution. Repeat these decisions until the owning bot acts on them.
  const reviews = own.filter((item) => item.review)
  const unsaid = own.filter((item) => !item.review && said.get(item.number) !== item.key)
  const fresh = unsaid.filter((item) => !item.dismissed).map((item) => item.number)
  const dismissed = unsaid.filter((item) => item.dismissed).map((item) => `#${item.number}`)
  if (unsaid.length === 0 && !reviews.length) {
    return null
  }
  const itemArg = fresh.length === 1 ? String(fresh[0]) : '<n>'
  const fix = `reversible local work needs no leave, so start it; deliver it if it is finished, set Waiting with what wakes you, or ask only at a real gate. If an agent already running in a terminal is doing it, hand it over with \`worker-start --terminal <handle> --item ${itemArg} --spec '...'\` so it counts.`
  const reviewNote = reviews.length
    ? `[Knotport: Review ${reviews.map((item) => `#${item.number} (${item.review?.kind === 'answer' ? 'owner answered' : 'worker finished'})`).join(', ')}. Read each item and check its result against done means. Finished: bot item deliver <n> --summary '...'. Not finished: start the next worker, or set Waiting. Set Needs you only if you can't go on without your owner. Dropped: bot item cancel <n> --reason '...'.]`
    : ''
  const idleNote =
    fresh.length === 0
      ? ''
      : fresh.length === 1
        ? `[Knotport: Item ${fresh[0]} is In progress but nothing is running for it: ${fix}]`
        : `[Knotport: Items ${fresh.join(', ')} are In progress but nothing is running for them: ${fix}]`
  // Said once per state, like the idle note, and never as a review: a dismissal owes the owner nothing.
  const dismissedNote =
    dismissed.length === 0
      ? ''
      : `[Knotport: ${dismissed.join(', ')}: Owner dismissed your question. That approves nothing: go on only with work you may already do without their answer, or drop it; do not ask again unless facts change.]`
  const given = (): void => {
    memo.delete(sessionId)
    memo.set(sessionId, new Map(own.map((item) => [item.number, item.key])))
    if (memo.size > IDLE_MEMO_MAX) {
      memo.delete(memo.keys().next().value ?? '')
    }
  }
  return { text: [reviewNote, dismissedNote, idleNote].filter(Boolean).join('\n'), given }
}
