// A bot asks to post one of its output files into the shared files of its group or 1:1 chat.
// Nothing is published here: the bot owner approves in Network > Shared with me first.
import path from 'node:path'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../../core'
import { botOfCaller, BOT_TOKEN_UNAUTHORIZED } from '../../../../bots/bot-of-caller'
import { admitHostFile } from '../../../../native-chat/agent-session-attachments/agent-session-attachment-path-copy'
import {
  getActiveChatService,
  getActivePeopleService
} from '../../../../people/chat/chat-service-slot'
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
    throw new InvalidArgumentError('Run this from a bot’s chat in a group or 1:1 chat.')
  }
  return { bot, sessionId }
}

/** A chat held to one member runs beside the bot's chat in the group, under its id. */
function chatOf(sessionId: string): string {
  return sessionId.split('-confined-')[0]!
}

/** Someone else's chat posts only what it made: a file in its conversation's own folder, to that same
 *  conversation. Undefined for the owner's chats. */
function memberChatScope(context: RpcContext, sessionId: string | undefined) {
  const policy = sessionId ? context.runtime.getSessionConfinementPolicy?.(sessionId) : null
  if (!policy?.confined && !sessionId?.includes('-confined-')) {
    return undefined
  }
  if (!policy?.memberConversationId) {
    throw new InvalidArgumentError('This chat cannot post files to a shared chat.')
  }
  return { spaceId: policy.memberConversationId, folder: policy.cwd }
}

/** The chat the bot is a member of: the named one, else the one this bot chat serves. */
function spaceOfBot(
  botId: string,
  sessionId: string | undefined,
  named: string | undefined
): { spaceId: string; directWith?: string } {
  const snapshot = getActiveChatService()?.snapshot()
  if (!snapshot || snapshot.status !== 'ready') {
    throw new InvalidArgumentError('Sign in to Knotport on this computer first.')
  }
  const fromSession = sessionId
    ? Object.entries(snapshot.botSessionIdsByConversation ?? {}).find(([, sessions]) =>
        sessions?.includes(chatOf(sessionId))
      )?.[0]
    : undefined
  const spaceId = named ?? fromSession
  const group = snapshot.groups?.find((entry) => entry.id === spaceId)
  const direct = group
    ? undefined
    : Object.values(snapshot.conversationsByPeer).find((chat) => chat?.id === spaceId)
  const chat = group ?? direct
  if (!chat) {
    throw new InvalidArgumentError(
      'Name the group with --space, or run this from the bot’s chat in that group or 1:1 chat.'
    )
  }
  if (!chat.botMembers?.some((member) => member.botId === botId)) {
    throw new InvalidArgumentError('This bot is not a member of that chat.')
  }
  if (!direct) {
    return { spaceId: chat.id }
  }
  const people = getActivePeopleService()?.snapshot()
  const peer =
    people?.status === 'ready'
      ? people.contacts.find(({ person }) => person.id === direct.peerAccountId)
      : undefined
  return { spaceId: direct.id, directWith: peer?.person.name ?? 'this chat' }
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
        throw new InvalidArgumentError('Shared files are not available on this host.')
      }
      const { bot, sessionId } = callingBot(context, params.callerSessionId)
      const member = memberChatScope(context, sessionId)
      if (member && params.spaceId && params.spaceId !== member.spaceId) {
        throw new InvalidArgumentError('This chat can only post to its own conversation.')
      }
      const space = spaceOfBot(bot.id, sessionId, member?.spaceId ?? params.spaceId)
      const absolute = path.isAbsolute(params.path) ? params.path : null
      if (!absolute) {
        throw new InvalidArgumentError('Give the file as an absolute path.')
      }
      const admitted = await admitHostFile(
        absolute,
        member
          ? { readScope: { kind: 'roots', roots: [member.folder], denied: [] } }
          : agentCallerHostPathAccess(context.agentPrincipal)
      )
      if (admitted.status !== 'file') {
        throw new InvalidArgumentError(
          admitted.status === 'folder' ? 'Name a file, not a folder.' : 'That file cannot be read.'
        )
      }
      const proposal = await proposer.propose({
        ...space,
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
