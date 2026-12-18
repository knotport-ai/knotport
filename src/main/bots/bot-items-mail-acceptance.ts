// The acceptance gate's words in a bot's mail: its owner accepted a delivery, asked for changes, or
// let the bot close the item itself (bot-item-acceptance.ts).
import { botItemDeliveryRevisionName } from '../../shared/bots/bot-item-delivery-revision'
import type { BotItemEventRecord, BotItemRecord } from './bot-items-schema'

type MailLine = { event: BotItemEventRecord; item: Pick<BotItemRecord, 'number'> }

/** The owner's grant on an `edited` event: true granted, false taken back, null for any other edit. */
export function autoCloseGrant(event: BotItemEventRecord): boolean | null {
  if (event.kind !== 'edited' || event.actor.kind !== 'owner') {
    return null
  }
  const fields = event.data.fields
  const change =
    typeof fields === 'object' && fields !== null && 'autoClose' in fields ? fields.autoClose : null
  const to = typeof change === 'object' && change !== null && 'to' in change ? change.to : null
  return typeof to === 'boolean' ? to : null
}

/** The revision an owner's move names (` v2`, ` on v2`); empty for one from before revisions. */
function revisionWords(event: BotItemEventRecord, lead = ''): string {
  const rev = event.data.rev
  return typeof rev === 'number' && Number.isSafeInteger(rev) && rev > 0
    ? ` ${lead ? `${lead} ` : ''}${botItemDeliveryRevisionName(rev)}`
    : ''
}

function nextRevisionWords(event: BotItemEventRecord): string {
  const rev = event.data.rev
  return typeof rev === 'number' && Number.isSafeInteger(rev) && rev > 0
    ? `, which becomes ${botItemDeliveryRevisionName(rev + 1)}`
    : ''
}

/** What the mail tells the bot to do next about acceptance. `changesRequested` so the plain "answered"
 *  line stands aside for the Request changes one, which says what to do. */
export function acceptanceNextLines(
  lines: readonly MailLine[],
  who: string
): { next: (string | null)[]; changesRequested: boolean } {
  const accepted = lines.find(
    ({ event }) =>
      event.kind === 'status' && event.data.to === 'done' && event.data.cause === 'accept'
  )
  const changes = lines.find(
    ({ event }) => event.kind === 'status' && event.data.effect === 'request_changes'
  )
  const autoClose = lines.find(({ event }) => autoCloseGrant(event) !== null)
  return {
    changesRequested: changes !== undefined,
    next: [
      accepted
        ? `${who} accepted your delivery${revisionWords(accepted.event)}, which closed the item: nothing more is owed on it.`
        : null,
      changes
        ? `${who} requested changes${revisionWords(changes.event, 'on')}: read their notes on the item, make them, and hand the result over again with \`knotport bot item deliver ${changes.item.number} --summary '...'\`${nextRevisionWords(changes.event)}.`
        : null,
      autoClose
        ? autoCloseGrant(autoClose.event)
          ? `${who} let you close item ${autoClose.item.number} yourself: once its workers, PRs and waits clear and done means is met, \`knotport bot item done ${autoClose.item.number}\` closes it.`
          : `${who} took back closing item ${autoClose.item.number} yourself: hand its result over with \`knotport bot item deliver ${autoClose.item.number} --summary '...'\` when it is ready.`
        : null
    ]
  }
}
