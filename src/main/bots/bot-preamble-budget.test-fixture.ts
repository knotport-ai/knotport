// One budget for what a frontier-native bot is told before its SOUL.md and MEMORY.md, on every platform.
import type { ChiefOfStaffTrustContext } from '../../shared/bots/chief-of-staff-policy'
import { BOT_NAME_MAX_LENGTH } from '../../shared/bot-types'

/** For any bot: the longest name, in any script, and the longest trust label included. */
export const BOT_PREAMBLE_MAX_BYTES = 3_000
/** For a bot with an everyday name, which leaves the room a long one needs. */
export const BOT_PREAMBLE_USUAL_MAX_BYTES = 2_750

export const LONGEST_BOT_NAMES = ['a', '文', '🧭'].map((letter) =>
  letter.repeat(BOT_NAME_MAX_LENGTH / letter.length)
)

export const EVERY_TRUST_CONTEXT: readonly (ChiefOfStaffTrustContext | null)[] = [
  null,
  { isOwner: true },
  { isOwner: false },
  { isOwner: false, isSharedGroup: true },
  { isOwner: false, isExternalPeer: true },
  { isOwner: false, isUntrustedWebhook: true },
  { isOwner: false, isExternalSandbox: true }
]
