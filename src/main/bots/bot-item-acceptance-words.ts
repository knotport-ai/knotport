// The acceptance gate's refusal in words a bot acts on (bot-item-acceptance.ts): what makes the item
// deliverable, where its newest delivery revision stands in the ledger, and how to hand it over again.
import { botItemEventId } from '../../shared/bots/bot-items'
import type { BotItemDeliveryRevision } from '../../shared/bots/bot-item-delivery-revision'
import type { BotItemCloseFacts } from './bot-item-acceptance'

export function evidenceWords(facts: BotItemCloseFacts): string {
  const { workers, prs, attachments } = facts.evidence
  const parts = [
    workers > 0 ? `${workers} worker${workers === 1 ? '' : 's'}` : null,
    prs > 0 ? `${prs} PR${prs === 1 ? '' : 's'}` : null,
    attachments > 0 ? `${attachments} attachment${attachments === 1 ? '' : 's'}` : null
  ].filter((part) => part !== null)
  return parts.length > 0 ? parts.join(', ') : 'no declaration that it is self-closing'
}

export function handOverWords(number: number, cli: string): string {
  return [
    `Hand it over for acceptance: \`${cli} bot item deliver ${number} --summary '<what changed, where it is, how to check it>' [--maturity local-only|pushed|pr-open|merged|none] [--file <path>]...\` (your owner gets Accept and Request changes),`,
    `or ask for a check with \`${cli} bot item set ${number} --status needs-you --intent verify --comment '...' --ask '...?'\`.`,
    'Your owner can also mark it done from the item, or let you close it yourself there.'
  ].join(' ')
}

/** The ledger facts a refusal carries in its data, for a bot or a test reading it. */
export function ledgerRefusalData(
  facts: BotItemCloseFacts,
  revisions: readonly BotItemDeliveryRevision[]
): { revision: Pick<BotItemDeliveryRevision, 'rev' | 'deliveryId' | 'outcome'> | null } & {
  acceptedDelivery: string | null
} {
  const newest = revisions.at(-1)
  return {
    revision: newest
      ? { rev: newest.rev, deliveryId: newest.deliveryId, outcome: newest.outcome }
      : null,
    acceptedDelivery:
      facts.acceptance && facts.acceptance.delivery !== null
        ? botItemEventId(facts.acceptance.delivery)
        : null
  }
}
