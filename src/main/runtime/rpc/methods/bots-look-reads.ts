// Whose records a look may read. A bot's own look keeps to its own: what another bot has open is that
// bot's, and reading it is how one bot ends up chasing another's work. The Superagent reads them all.
import { superagentMay } from '../../../../shared/bots/chief-of-staff-policy'
import { InvalidArgumentError } from '../core'
import { verifiedCaller, type VerifiedCallerContext } from './bots-verified-caller'

export const LOOK_READS_OWN =
  'This run reads only your own items and chats. The other bots look after theirs, so leave those to them.'

/** Refuses a look, or a goal's run, that reaches for another bot's records, and an agent asking for
 *  someone besides the owner that does. */
export function assertLookReadsOwn(
  context: VerifiedCallerContext,
  callerSessionId: string | undefined,
  botId: string
): void {
  const { runtime } = context
  const { sessionId, principal, trusted } = verifiedCaller(context, callerSessionId)
  // Runtime test fakes may omit the store.
  const looking = sessionId ? runtime.lookAround?.botOfLook(sessionId) : null
  const own = looking ?? (trusted ? null : principal?.botId)
  if (!own || own === botId) {
    return
  }
  const bot = runtime.bots.list().find(({ id }) => id === own)
  if (!trusted || !superagentMay(bot, 'bots')) {
    throw new InvalidArgumentError(LOOK_READS_OWN)
  }
}
