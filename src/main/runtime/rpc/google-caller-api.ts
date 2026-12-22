// The Google account a google.* call acts as, once the calling run may use Google at all, and who a
// bot's write is for when someone other than its owner asked.
import { askedByLine, withAskedBy, type BotWriteTurn } from '../../bots/bot-owner-writes'
import { turnActsForOwner } from '../../bots/bot-request-asker'
import {
  BOT_TOKEN_ENDED,
  BOT_TOKEN_UNAUTHORIZED,
  botOfToken,
  type BotTokenCallerContext
} from '../../bots/bot-of-caller'
import { botOfSession } from '../../bots/bot-session-tabs'
import {
  enforceLiveConnectorPermission,
  LiveConnectorPolicyError
} from '../../context-adapters/live-connector-policy-gate'
import { botGoogleGrantAccess } from '../../context-adapters/connector-grants'
import { grantsOfBot } from '../../context-adapters/connector-policy-store'
import { googleApi, type GoogleApi } from '../../google/google-api-client'
import { listGoogleAccounts, readGoogleDefaultAccount } from '../../google/google-credential-store'
import { gmailLinksAccount } from '../../google/google-gmail-ref'
import {
  botGoogleAccountFilter,
  botGoogleDefault,
  botMayUseGoogleAccount,
  googleAccountNotAllowed
} from '../../../shared/google/google-bot-accounts'
import type { ContextOperation } from '../../../shared/context-adapters/types'
import { InvalidArgumentError, type RpcContext } from './core'
import { readBotWriteTurn } from './methods/bot-write-turn'

type GoogleCaller = { botToken?: string; callerSessionId?: string }

export type GoogleConnectorKind = 'gmail' | 'google_calendar' | 'google_drive'

export type GooglePolicyAction = {
  connector: GoogleConnectorKind
  operation: ContextOperation
  /** The RPC method's own name: approving a write runs that method again with the same params. */
  actionKind: string
}

/** The account an approval is pinned to, so changing the default later can't redirect it. */
async function approvalAccount(resolved: string | undefined): Promise<string | undefined> {
  if (resolved) {
    return resolved
  }
  const preferred = await readGoogleDefaultAccount()
  return 'email' in preferred ? (preferred.email ?? undefined) : undefined
}

function callerTokenContext(
  context: Partial<Pick<RpcContext, 'caller' | 'agentPrincipal' | 'agentBrokerChannel'>>
): BotTokenCallerContext {
  return {
    caller: context.caller,
    agentPrincipal: context.agentPrincipal,
    agentBrokerChannel: context.agentBrokerChannel
  }
}

/** `gmailRefs`: the Gmail refs a command names; a web link's account stands in for --account. */
export async function googleApiForCaller(
  params: GoogleCaller & { account?: string },
  context: RpcContext,
  gmailRefs: readonly (string | undefined)[] = [],
  policyAction?: GooglePolicyAction
): Promise<GoogleApi> {
  const caller = botOfToken(
    context.runtime,
    params.botToken,
    context.pairedDeviceId,
    undefined,
    callerTokenContext(context)
  )
  if (caller.kind === 'unauthorized') {
    throw new InvalidArgumentError(BOT_TOKEN_UNAUTHORIZED)
  }
  if (caller.kind === 'ended') {
    throw new InvalidArgumentError(BOT_TOKEN_ENDED)
  }
  const linked = params.account
    ? undefined
    : await gmailLinksAccount(
        gmailRefs.filter((ref) => ref !== undefined),
        () => callerGoogleAccounts(params, context, policyAction?.connector)
      )
  const resolvedAccount = await googleCallerAccount(
    linked ? { ...params, account: linked } : params,
    context,
    policyAction?.connector
  )
  if (caller.kind === 'bot') {
    let actsFor: 'owner' | 'non_owner' = caller.principal?.actsFor ?? 'owner'
    if (!caller.principal && params.callerSessionId) {
      const writeTurn = await readGoogleWriteTurn(params, context)
      if (writeTurn && !turnActsForOwner(writeTurn.turn)) {
        actsFor = 'non_owner'
      }
    }
    const operation = policyAction?.operation ?? 'read'
    const account = operation === 'write' ? await approvalAccount(resolvedAccount) : resolvedAccount
    const originSessionId = caller.principal?.sessionId ?? params.callerSessionId
    try {
      enforceLiveConnectorPermission({
        botId: caller.bot.id,
        connector: policyAction?.connector ?? 'gmail',
        operation,
        actionKind: policyAction?.actionKind ?? 'google.api',
        actsFor,
        tainted: caller.principal?.tainted === true,
        accountId: account,
        bot: caller.bot,
        ...(originSessionId ? { originSessionId } : {}),
        ...(policyAction && operation === 'write'
          ? {
              payload: { ...params },
              replay: {
                method: policyAction.actionKind,
                params: { ...params, ...(account ? { account } : {}) }
              }
            }
          : {})
      })
    } catch (error) {
      if (error instanceof LiveConnectorPolicyError) {
        throw new InvalidArgumentError(error.message)
      }
      throw error
    }
  }
  return googleApi(resolvedAccount)
}

/** The connected accounts this caller may name: a bot limited to some sees only those. */
async function callerGoogleAccounts(
  params: GoogleCaller,
  context: RpcContext,
  connector?: GoogleConnectorKind
): Promise<string[]> {
  const caller = botOfToken(
    context.runtime,
    params.botToken,
    context.pairedDeviceId,
    undefined,
    callerTokenContext(context)
  )
  const mayUse =
    caller.kind === 'bot'
      ? botGoogleAccountFilter(
          botGoogleGrantAccess(grantsOfBot(caller.bot), caller.bot.id, connector)
        )
      : undefined
  const emails = (await listGoogleAccounts()).map((entry) => entry.email)
  return mayUse ? emails.filter(mayUse) : emails
}

/**
 * The account a call acts as. A bot limited to some accounts may name only those, and without
 * --account uses its own default; the owner, and a bot with every account, keep the computer's.
 */
export async function googleCallerAccount(
  params: GoogleCaller & { account?: string },
  context: Pick<RpcContext, 'runtime' | 'pairedDeviceId'> &
    Partial<Pick<RpcContext, 'caller' | 'agentPrincipal' | 'agentBrokerChannel'>>,
  connector?: GoogleConnectorKind
): Promise<string | undefined> {
  const caller = botOfToken(
    context.runtime,
    params.botToken,
    context.pairedDeviceId,
    undefined,
    callerTokenContext(context)
  )
  if (caller.kind === 'unauthorized') {
    throw new InvalidArgumentError(BOT_TOKEN_UNAUTHORIZED)
  }
  if (caller.kind === 'ended') {
    throw new InvalidArgumentError(BOT_TOKEN_ENDED)
  }
  const access =
    caller.kind === 'bot'
      ? botGoogleGrantAccess(grantsOfBot(caller.bot), caller.bot.id, connector)
      : null
  if (caller.kind !== 'bot' || access?.kind !== 'some') {
    return params.account
  }
  if (params.account) {
    if (!botMayUseGoogleAccount(access, params.account)) {
      throw new InvalidArgumentError(
        googleAccountNotAllowed(caller.bot.name, params.account, access)
      )
    }
    return params.account
  }
  const fallback = botGoogleDefault(access, await readGoogleDefaultAccount())
  if ('unreadable' in fallback) {
    throw new InvalidArgumentError(
      `Couldn't read this computer's default Google account. ${fallback.unreadable} Name one with --account: ${access.accounts.join(', ')}.`
    )
  }
  const account = fallback.email
  if (!account) {
    throw new InvalidArgumentError(
      `No Google account is chosen for ${caller.bot.name}. Ask your owner to choose one in Knotport.`
    )
  }
  return account
}

/** The calling bot's turn for a write it makes as its owner; null for the owner, when unreadable, or
 *  when the session named is not a chat of the token's bot. */
async function readGoogleWriteTurn(
  caller: GoogleCaller,
  context: RpcContext
): Promise<BotWriteTurn | null> {
  const bot = botOfToken(
    context.runtime,
    caller.botToken,
    context.pairedDeviceId,
    undefined,
    callerTokenContext(context)
  )
  const sessionId =
    bot.kind === 'bot'
      ? (bot.principal?.sessionId ?? caller.callerSessionId)
      : caller.callerSessionId
  if (
    bot.kind !== 'bot' ||
    !sessionId ||
    botOfSession(context.runtime.bots, sessionId)?.id !== bot.bot.id
  ) {
    return null
  }
  return readBotWriteTurn(context.runtime, sessionId, context.pairedDeviceId).catch(
    (error: unknown) => {
      console.warn('[bots] could not read the turn for a Google write', error)
      return null
    }
  )
}

/** "asked by <name> via <bot>" for a bot's write when someone other than its owner asked, else null. */
export async function googleWriteAskedBy(
  caller: GoogleCaller,
  context: RpcContext
): Promise<string | null> {
  return askedByLine(await readGoogleWriteTurn(caller, context))
}

/** The text ending with "asked by <name> via <bot>" when a bot writes it for someone else. */
export async function attributedGoogleText(
  text: string | undefined,
  caller: GoogleCaller,
  context: RpcContext
): Promise<string | undefined> {
  return text === undefined
    ? undefined
    : withAskedBy(text, await readGoogleWriteTurn(caller, context))
}
