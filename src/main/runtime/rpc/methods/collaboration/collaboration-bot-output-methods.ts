// A group bot asks to post one of its output files into the shared space its group belongs to.
// Nothing is published here: the bot owner approves in Network > Shared with me first.
import path from 'node:path'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../../core'
import { botOfCaller, BOT_TOKEN_UNAUTHORIZED } from '../../../../bots/bot-of-caller'
import { admitHostFile } from '../../../../native-chat/agent-session-attachments/agent-session-attachment-path-copy'
import { getActiveChatService } from '../../../../people/chat/chat-service-slot'
import { getBotOutputProposer } from '../../../../people/collaboration-bot-output-slot'
import { sessionCallerOf } from '../../../orchestration/addressing/orchestration-caller-identity'
import { agentCallerHostPathAccess } from '../agent-caller-host-path-access'
import {
  CollaborationBotOutputProposeParams,
  CollaborationBotOutputStatusParams
} from '../../../../../shared/rpc-contract/collaboration/collaboration-bot-output-params'

function callingBot(context: RpcContext, callerSessionId: string | undefined) {
  if (context.agentBrokerChannel === true && !context.agentPrincipal) {
    throw new InvalidArgumentError(BOT_TOKEN_UNAUTHORIZED)
  }
  const sessionId =
    context.agentPrincipal?.sessionId ??
    sessionCallerOf(context.orchestrationCaller)?.sessionId ??
    (context.pairedDeviceId === undefined ? callerSessionId : undefined)
  const bot = context.agentPrincipal
    ? (context.runtime.bots.list().find((entry) => entry.id === context.agentPrincipal?.botId) ??
      null)
    : context.runtime.bots && context.runtime.lookAround
      ? botOfCaller(context.runtime, sessionId, context.pairedDeviceId)
      : null
  if (!bot) {
    throw new InvalidArgumentError('Run this from a bot’s chat in a shared space.')
  }
  return { bot, sessionId }
}

/** The group the bot is a member of: the named space, else the group this bot chat serves. */
function spaceOfBot(botId: string, sessionId: string | undefined, named: string | undefined) {
  const snapshot = getActiveChatService()?.snapshot()
  if (!snapshot || snapshot.status !== 'ready') {
    throw new InvalidArgumentError('Sign in to Knotport on this computer first.')
  }
  const groups = snapshot.groups ?? []
  const fromSession = sessionId
    ? Object.entries(snapshot.botSessionIdsByConversation ?? {}).find(([, sessions]) =>
        sessions?.includes(sessionId)
      )?.[0]
    : undefined
  const spaceId = named ?? fromSession
  const group = groups.find((entry) => entry.id === spaceId)
  if (!group) {
    throw new InvalidArgumentError(
      'Name the shared space with --space, or run this from the bot’s chat in that group.'
    )
  }
  if (!group.botMembers.some((member) => member.botId === botId)) {
    throw new InvalidArgumentError('This bot is not a member of that group.')
  }
  return group.id
}

export const COLLABORATION_BOT_OUTPUT_METHODS = [
  defineMethod({
    name: 'collaboration.botOutputs.propose',
    permission: 'workspace',
    share: 'not-shared',
    params: CollaborationBotOutputProposeParams,
    handler: async (params, context) => {
      const proposer = getBotOutputProposer()
      if (!proposer) {
        throw new InvalidArgumentError('Shared spaces are not available on this host.')
      }
      const { bot, sessionId } = callingBot(context, params.callerSessionId)
      const spaceId = spaceOfBot(bot.id, sessionId, params.spaceId)
      const absolute = path.isAbsolute(params.path) ? params.path : null
      if (!absolute) {
        throw new InvalidArgumentError('Give the file as an absolute path.')
      }
      const admitted = await admitHostFile(
        absolute,
        agentCallerHostPathAccess(context.agentPrincipal)
      )
      if (admitted.status !== 'file') {
        throw new InvalidArgumentError(
          admitted.status === 'folder' ? 'Name a file, not a folder.' : 'That file cannot be read.'
        )
      }
      const proposal = await proposer.propose({
        spaceId,
        botId: bot.id,
        botName: bot.name,
        sourcePath: admitted.real,
        name: params.name,
        note: params.note
      })
      return {
        ...proposal,
        message: `Waiting for the owner to approve posting ${proposal.name} to ${proposal.spaceTitle}.`
      }
    }
  }),
  defineMethod({
    name: 'collaboration.botOutputs.status',
    permission: 'workspace',
    share: 'not-shared',
    params: CollaborationBotOutputStatusParams,
    handler: async ({ proposalId }, context) => {
      const { bot } = callingBot(context, undefined)
      const status = getBotOutputProposer()?.status(proposalId)
      if (!status || status.botId !== bot.id) {
        throw new InvalidArgumentError('proposal_not_found')
      }
      return status
    }
  })
] as const
