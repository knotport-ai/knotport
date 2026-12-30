// Who is really asking. An agent's requests carry a signed token that names its bot and its chat, so what
// the request says of itself has to agree with it; the owner's own CLI carries none and is taken at its word.
import type { Bot } from '../../../../shared/bot-types'
import { BOT_TOKEN_ENDED, BOT_TOKEN_UNAUTHORIZED, botOfCaller } from '../../../bots/bot-of-caller'
import { sameSession } from '../../orchestration/addressing/session-lineage/canonical-knotport-session-id'
import type { SessionCapabilityTokenPayload } from '../../../security/session-capability-token'
import { isSessionTainted } from '../../../security/taint-policy'
import { sessionCallerOf } from '../../orchestration/addressing/orchestration-caller-identity'
import type { RpcContext } from '../core'

export const CALLER_MISMATCH =
  'This request names another chat than the one it came from. Run it from the bot’s own chat, as that chat.'

export type VerifiedCallerContext = Pick<
  RpcContext,
  | 'runtime'
  | 'pairedDeviceId'
  | 'orchestrationCaller'
  | 'orchestrationCompatibilityEvidence'
  | 'caller'
  | 'agentPrincipal'
  | 'agentBrokerChannel'
>

export type VerifiedCaller = {
  /** The chat or run that asks. None for the owner's window, a terminal of theirs or a paired client. */
  sessionId: string | undefined
  /** Signed by this host for the agent that asks; the owner's own CLI has none. */
  principal: SessionCapabilityTokenPayload | undefined
  /** It works for the owner alone, and nothing from outside has a say in what it asks. */
  trusted: boolean
}

const refused = (message: string): Error => Object.assign(new Error(message), { code: 'forbidden' })

/** The token's bot, unless it ended or the chat it signs is another bot's. */
function assertPrincipalBot(
  { runtime }: Pick<RpcContext, 'runtime'>,
  { principalKind, botId, sessionId }: SessionCapabilityTokenPayload
): void {
  // A worker's token names no bot: it carries its own chat's id there.
  if (principalKind === 'worker') {
    return
  }
  if (!runtime.bots.list().some(({ id }) => id === botId)) {
    throw refused(BOT_TOKEN_ENDED)
  }
  const chatBot = botOfCaller(runtime, sessionId, undefined)
  if (chatBot && chatBot.id !== botId) {
    throw refused(CALLER_MISMATCH)
  }
}

/** Every read and proposal of a bot starts here, so none goes by a chat its caller merely claims. */
export function verifiedCaller(
  context: VerifiedCallerContext,
  callerSessionId: string | undefined
): VerifiedCaller {
  const { agentPrincipal: principal } = context
  const paired = context.pairedDeviceId !== undefined || context.caller?.kind === 'paired-device'
  const agent =
    principal !== undefined ||
    context.agentBrokerChannel === true ||
    context.caller?.kind === 'agent-session'
  // Only this host signs for its agents, so one that shows no token, or calls from elsewhere, is no one.
  if (agent && (!principal || paired)) {
    throw refused(BOT_TOKEN_UNAUTHORIZED)
  }
  // A session id names a chat only on its own host, so a paired client's claim names none.
  const claimed = paired ? undefined : callerSessionId || undefined
  const proven = sessionCallerOf(context.orchestrationCaller)?.sessionId
  const named = [principal?.sessionId, proven, claimed].flatMap((id) => id ?? [])
  // What its environment says as well, though only a session the host looked up counts as one.
  const said = paired ? undefined : context.orchestrationCompatibilityEvidence?.agentSessionId
  if (named.some((id) => !sameSession(id, named[0]!) || (said && !sameSession(id, said)))) {
    throw refused(CALLER_MISMATCH)
  }
  if (principal) {
    assertPrincipalBot(context, principal)
  }
  return {
    sessionId: claimed ?? named[0],
    principal,
    trusted:
      (!principal || (principal.actsFor === 'owner' && !principal.tainted)) &&
      !named.some((id) => isSessionTainted(id))
  }
}

/** The bot whose chat or run asks; null for the owner's window or terminal, and for a paired client. */
export function botOfVerifiedCaller(
  { runtime }: Pick<RpcContext, 'runtime'>,
  { sessionId }: VerifiedCaller
): Bot | null {
  return botOfCaller(runtime, sessionId, undefined)
}
