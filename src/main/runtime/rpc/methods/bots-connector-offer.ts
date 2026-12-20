import { AppleStatusSchema, isAppleSource } from '../../../../shared/bots/apple-events'
import { appleCaller } from './bots-apple'
// `knotport bot connectors --offer`: a bot that needs Slack, Linear, GitHub, Google or MCP asks Knotport to put a
// Connect card in its chat, instead of telling its owner where to click.
import { noWindowAnswersGoogleCards } from '../../../google/google-card-reach'
import { readMcpHostList } from '../../../mcp-servers/mcp-host-list'
import { randomUUID } from 'node:crypto'
import type { Bot } from '../../../../shared/bot-types'
import { withBotsCloudClient } from '../../../connector-cloud/bots-cloud-client'
import {
  connectorOfferBody,
  connectorOfferReply,
  googleOfferReply,
  signInOfferReply,
  type ConnectorOffer
} from '../../../../shared/bots/bot-connector-offer'
import { BotConnectorOffer } from '../../../../shared/rpc-contract/bots-look-around-params'
import { hostGoogleBotState } from '../../../bots/bot-google-access'
import { botOfSession } from '../../../bots/bot-session-tabs'
import { LOOK_AROUND_REFUSAL } from '../../../bots/bot-look-around-policy'
import { refuseBotGroupRoomCard } from '../../../bots/bot-group-session-access'
import { getStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { KnotportRuntimeService } from '../../knotport-runtime'
import { defineMethod, InvalidArgumentError } from '../core'
import { knotportSignInServer } from '../../../bots/knotport-sign-in-server'
import {
  connectorOfferThreadNote,
  type ConnectorOfferCardKind
} from '../../../../shared/bots/bot-connector-offer-thread-note'
import { findLinksForSession } from '../../../external-conversations/external-conversation-links'
import { runtimeChatHost } from '../../../external-conversations/external-conversation-chat'
import { CONNECTOR_OFFER_NO_DIRECTIONS } from '../../../../shared/bots/connector-offer-directions'

/** The bot whose own chat on this host asks; never one a paired device or a Look around names. */
function offeringBot(
  runtime: KnotportRuntimeService,
  callerSessionId: string,
  pairedDeviceId: string | undefined
): Bot {
  // A session id names a chat only on its own host.
  const bot = pairedDeviceId === undefined ? botOfSession(runtime.bots, callerSessionId) : null
  if (!bot) {
    throw new InvalidArgumentError("Run this from a bot's chat.")
  }
  if (runtime.lookAround.botOfLook(callerSessionId)) {
    throw new InvalidArgumentError(LOOK_AROUND_REFUSAL)
  }
  return bot
}

/** Puts the Connect card in the asking chat; false when the chat changed before it was written. */
export async function postConnectorOffer(
  callerSessionId: string,
  bot: Pick<Bot, 'name'>,
  offer: ConnectorOffer,
  runtime: Pick<KnotportRuntimeService, 'servesWithoutWindow'>
): Promise<boolean> {
  refuseBotGroupRoomCard(callerSessionId)
  const host = getStructuredAgentSessionHost()
  // Null for a session this host doesn't run.
  const destination = await host?.captureAgentStartDestination(callerSessionId)
  if (!host || !destination) {
    throw new InvalidArgumentError('Run this from your chat in Knotport.')
  }
  return host.appendAgentStart(
    destination,
    {
      body: connectorOfferBody(offer, bot.name, knotportSignInServer(runtime)),
      messageId: `connector-offer:${randomUUID()}`
    },
    Date.now()
  )
}

export const CONNECTOR_OFFER_NOT_SHOWN =
  'No card was shown: this chat changed while Knotport was adding it. Run the same command again.'

/**
 * Posts the card and answers for it: when its chat answers a Slack, Linear or GitHub thread, the
 * answer says the card is only in Knotport and gives the line that sends the owner to it.
 */
export async function offerConnectorCard(
  runtime: Pick<
    KnotportRuntimeService,
    | 'servesWithoutWindow'
    | 'requireStore'
    | 'getExternalConversationSeam'
    | 'ensureStructuredAgentSessionHost'
  >,
  callerSessionId: string,
  bot: Pick<Bot, 'id' | 'name'>,
  offer: ConnectorOffer,
  message: string,
  kind: ConnectorOfferCardKind = {}
): Promise<{ shown: boolean; message: string }> {
  if (!(await postConnectorOffer(callerSessionId, bot, offer, runtime))) {
    return { shown: false, message: CONNECTOR_OFFER_NOT_SHOWN }
  }
  const note = connectorOfferThreadNote(
    bot.id,
    answeredThread(runtime, callerSessionId, bot),
    offer,
    kind
  )
  return {
    shown: true,
    message: note ? `${message.replace(CONNECTOR_OFFER_NO_DIRECTIONS, '')} ${note}` : message
  }
}

/** The bot's thread this turn answers, as its workers' reports go there; null for a turn in Knotport. */
function answeredThread(
  runtime: Pick<
    KnotportRuntimeService,
    'requireStore' | 'getExternalConversationSeam' | 'ensureStructuredAgentSessionHost'
  >,
  sessionId: string,
  bot: Pick<Bot, 'id'>
) {
  try {
    const seam = runtime.getExternalConversationSeam()
    if (!seam?.conversationTurn(runtimeChatHost(runtime), sessionId)) {
      return null
    }
    return (
      findLinksForSession(runtime.requireStore(), sessionId).find(
        (entry) => entry.link.bot?.botId === bot.id
      )?.link ?? null
    )
  } catch {
    // No store yet: the card is posted, so answer without the note rather than fail the offer.
    return null
  }
}

export const BOT_CONNECTOR_OFFER_METHOD = defineMethod({
  name: 'bots.connector.offer',
  permission: 'workspace',
  share: 'not-shared',
  params: BotConnectorOffer,
  handler: async ({ callerSessionId, source, workspace, serverId, continuation }, context) => {
    const { runtime, pairedDeviceId } = context
    runtime.bots.assertEnabled()
    const bot = offeringBot(runtime, callerSessionId, pairedDeviceId)
    const appleSources = [
      ...new Set([source, ...(continuation?.requiredConnectorIds ?? [])])
    ].filter(isAppleSource)
    if (appleSources.length) {
      const { run, validate } = await appleCaller(context, callerSessionId)
      for (const appleSource of appleSources) {
        const state = AppleStatusSchema.parse(
          await run({ botId: bot.id, botName: bot.name, source: appleSource }, validate)
        )
        if (state.authorization === 'unsupported') {
          throw new InvalidArgumentError('This connector is unavailable on the Mac.')
        }
      }
    }
    const group = continuation
      ? { ...continuation, offerGroupId: randomUUID(), sessionId: callerSessionId }
      : undefined
    if (
      source === 'mcp' &&
      !(await readMcpHostList()).servers.some((server) => server.id === serverId)
    ) {
      throw new InvalidArgumentError('Choose a managed MCP server on this host.')
    }
    const cloud = runtime.getConnectorCloud()
    const signIn = signInOfferReply(bot, source, cloud?.status(), knotportSignInServer(runtime))
    if (signIn) {
      if (signIn.offered) {
        const card = await offerConnectorCard(
          runtime,
          callerSessionId,
          bot,
          { botId: bot.id, source, signIn: true, ...(group ? { group, workspace } : {}) },
          signIn.message
        )
        return { offered: card.shown, message: card.message }
      }
      return signIn
    }
    if (source === 'webhook') {
      throw new InvalidArgumentError('Webhooks are offered only as Sign in.')
    }
    if (source === 'github' || group?.requiredConnectorIds.includes('github')) {
      // A setup card needs a cloud that actually serves the GitHub connector.
      const state = await withBotsCloudClient(cloud, (client) => client.githubState())
      if (!state.ok) {
        return {
          offered: false,
          message: 'GitHub connector setup is unavailable on this host.'
        }
      }
    }
    let answer: ReturnType<typeof connectorOfferReply>
    let kind: ConnectorOfferCardKind = {}
    if (isAppleSource(source)) {
      answer = {
        offered: true,
        message: 'Your owner can connect this service in Knotport on their Mac.'
      }
    } else if (source === 'mcp') {
      answer = {
        offered: true,
        message: 'Your owner now sees the managed MCP server in this chat.'
      }
    } else if (source === 'google') {
      const google = await hostGoogleBotState(bot)
      answer = googleOfferReply(google, {
        headless: noWindowAnswersGoogleCards(runtime),
        botName: bot.name
      })
      // Google already on: its Connected card adds another account (googleBotAsk).
      kind = { googleAnotherAccount: google.allowed && google.host === 'connected' }
    } else {
      answer = connectorOfferReply(bot, source, workspace)
    }
    const { addAccess, ...reply } = answer
    if (reply.offered || (group && source === 'linear')) {
      const card = await offerConnectorCard(
        runtime,
        callerSessionId,
        bot,
        {
          botId: bot.id,
          source,
          ...(group ? { group } : {}),
          ...(serverId ? { serverId } : {}),
          ...(workspace ? { workspace } : {}),
          ...(addAccess ? { addAccess } : {})
        },
        group
          ? 'Your owner can continue this task from the connector cards once all services are ready. Wait for their message.'
          : reply.message,
        kind
      )
      return { offered: card.shown, message: card.message }
    }
    return reply
  }
})
