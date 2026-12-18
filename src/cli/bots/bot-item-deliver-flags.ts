// `bot item deliver`'s revision flags (--maturity, --commit, --branch) and the host capabilities a delivery
// needs: v1 takes deliveries at all; v2 (the ledger) takes the revision facts, which a v1 host would drop.
import {
  BOTS_ITEM_ACCEPTANCE_LEDGER_RUNTIME_CAPABILITY,
  BOTS_ITEM_ACCEPTANCE_RUNTIME_CAPABILITY
} from '../../shared/bot-runtime-capabilities'
import {
  BOT_ITEM_DELIVERY_COMMIT_PATTERN,
  BOT_ITEM_DELIVERY_MATURITIES,
  isBotItemDeliveryBranch,
  parseBotItemDeliveryMaturity,
  type BotItemDeliveryMaturity
} from '../../shared/bots/bot-item-delivery-revision'
import { getOptionalStringFlag } from '../arguments/flags'
import type { HandlerContext } from '../dispatch/dispatch'
import { RuntimeClientError } from '../runtime/connection/types'

/** A host capability a write needs, and what to say to a host without it. */
export type HostNeed = { capability: string; refused: string }

const ACCEPTANCE_NEED: HostNeed = {
  capability: BOTS_ITEM_ACCEPTANCE_RUNTIME_CAPABILITY,
  refused:
    'This Knotport host does not take item deliveries yet. Update Knotport on that host, or ask your owner to check the result with `knotport bot item set <id> --status needs-you --intent verify`.'
}

const LEDGER_NEED: HostNeed = {
  capability: BOTS_ITEM_ACCEPTANCE_LEDGER_RUNTIME_CAPABILITY,
  refused:
    'This Knotport host does not record --maturity, --commit or --branch on a delivery yet. Update Knotport on that host, or deliver without them and say how far the work got in --summary.'
}

export type DeliveryRevisionFlags = {
  maturity?: BotItemDeliveryMaturity
  commit?: string
  branch?: string
}

/** --maturity, --commit and --branch, checked here so a typo never reaches the host. */
export function deliveryRevisionFlags(flags: HandlerContext['flags']): DeliveryRevisionFlags {
  const maturityWord = getOptionalStringFlag(flags, 'maturity')?.trim().toLowerCase()
  const commit = getOptionalStringFlag(flags, 'commit')?.trim()
  const branch = getOptionalStringFlag(flags, 'branch')?.trim()
  const maturity =
    maturityWord === undefined ? undefined : parseBotItemDeliveryMaturity(maturityWord)
  if (maturity === null) {
    throw new RuntimeClientError(
      'invalid_argument',
      `--maturity takes ${BOT_ITEM_DELIVERY_MATURITIES.join(', ')}: local-only when nothing is pushed yet, none when the delivery is no code change.`
    )
  }
  if (commit !== undefined && !BOT_ITEM_DELIVERY_COMMIT_PATTERN.test(commit)) {
    throw new RuntimeClientError(
      'invalid_argument',
      '--commit takes a commit hash (7 to 64 hex digits).'
    )
  }
  if (branch !== undefined && !isBotItemDeliveryBranch(branch)) {
    throw new RuntimeClientError('invalid_argument', '--branch takes a branch name.')
  }
  return {
    ...(maturity ? { maturity } : {}),
    ...(commit ? { commit } : {}),
    ...(branch ? { branch } : {})
  }
}

/** What the host must advertise for this delivery: the ledger only when a revision flag is set. */
export function deliveryNeeds(revision: DeliveryRevisionFlags): HostNeed[] {
  return Object.keys(revision).length > 0 ? [ACCEPTANCE_NEED, LEDGER_NEED] : [ACCEPTANCE_NEED]
}
