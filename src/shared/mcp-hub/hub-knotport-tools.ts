import { z } from 'zod'
import { AgentReadParams, AgentSendParams } from '../rpc-contract/agent-conversation-params'
import {
  BotItemsOwnerComment,
  BotItemsOwnerList,
  BotItemsOwnerShow,
  BotItemsOwnerStatus
} from '../rpc-contract/bot-item-owner-params'
import { BotChats } from '../rpc-contract/bots-params'
import {
  CollabConsensusProposeParams,
  CollabConsensusReadParams,
  CollabProjectParams
} from '../rpc-contract/collab-params'
import { requiredString } from '../rpc-contract/rpc-param-primitives'
import { hubTools, type HubToolArgs, type HubToolSpec } from './hub-tool-spec'

const chat = hubTools('knotport_chat')
const tasks = hubTools('knotport_tasks')
const collab = hubTools('knotport_collab')

const NAMED_BOT = { botId: requiredString('Name the bot by its id') }
const NAMED_PROJECT = { project: requiredString('Name the Project by its id') }

const quoted = (label: string, field: string) => (args: HubToolArgs) => {
  const said = args[field]
  const line = typeof said === 'string' ? said.replace(/\s+/g, ' ').trim() : ''
  return line ? `${label}: "${line.length > 80 ? `${line.slice(0, 79)}…` : line}"` : label
}

const CHAT_TOOLS: readonly HubToolSpec[] = [
  chat.read({
    name: 'knotport_chat_bots',
    method: 'bots.roster',
    params: () => z.strictObject({}),
    fixed: { withoutChats: true },
    title: 'List Knotport bots',
    description: "List the owner's Knotport bots and what each is for."
  }),
  chat.read({
    name: 'knotport_chat_list',
    method: 'bots.chats',
    params: () => BotChats.omit({ callerSessionId: true }).extend(NAMED_BOT),
    title: "List a bot's chats",
    description: "List a bot's chats, newest first."
  }),
  chat.read({
    name: 'knotport_chat_read',
    method: 'agent.read',
    params: () => AgentReadParams,
    title: 'Read a Knotport chat',
    description: "Read a chat's recent messages by the id knotport_chat_list returned."
  }),
  chat.write({
    name: 'knotport_chat_send',
    method: 'agent.send',
    params: () => AgentSendParams.omit({ now: true }),
    title: 'Send a message to a Knotport chat',
    description: 'Send a message into a chat, which wakes its bot. Read the answer later.',
    signedArg: 'text',
    summarize: quoted('Send a message to a Knotport chat', 'text')
  })
]

const TASK_TOOLS: readonly HubToolSpec[] = [
  tasks.read({
    name: 'knotport_tasks_list',
    method: 'bots.items.owner.list',
    params: () => BotItemsOwnerList.pick({ botId: true, closedCursor: true }),
    fixed: { summary: true },
    title: "List a bot's tasks",
    description: "List a bot's open tasks and its latest closed ones."
  }),
  tasks.read({
    name: 'knotport_tasks_get',
    method: 'bots.items.owner.show',
    params: () => BotItemsOwnerShow.pick({ item: true, before: true }).extend(NAMED_BOT),
    fixed: { newest: true },
    title: 'Read a Knotport task',
    description: 'Read a task with its latest activity.'
  }),
  tasks.write({
    name: 'knotport_tasks_comment',
    method: 'bots.items.owner.comment',
    params: () =>
      z.strictObject({
        item: BotItemsOwnerComment.shape.item,
        text: requiredString('Missing text'),
        ...NAMED_BOT
      }),
    fixed: { plain: true },
    title: 'Comment on a Knotport task',
    description: 'Comment on a task; its bot reads it.',
    signedArg: 'text',
    summarize: quoted('Comment on a Knotport task', 'text')
  }),
  tasks.write({
    name: 'knotport_tasks_set_status',
    method: 'bots.items.owner.status',
    params: () =>
      BotItemsOwnerStatus.pick({ items: true, status: true, comment: true, note: true }).extend(
        NAMED_BOT
      ),
    title: 'Change the status of Knotport tasks',
    description: 'Set the status of tasks. needs_you puts a task in front of the owner for review.',
    summarize: (args) => `Set Knotport tasks to ${String(args.status).replace('_', ' ')}`
  })
]

const COLLAB_TOOLS: readonly HubToolSpec[] = [
  collab.read({
    name: 'knotport_collab_projects',
    method: 'project.list',
    params: () => z.strictObject({}),
    title: 'List Knotport Projects',
    description: 'List the Projects on this computer, for the project argument.'
  }),
  collab.read({
    name: 'knotport_collab_consensus',
    method: 'collab.consensus.read',
    params: () => CollabConsensusReadParams.extend(NAMED_PROJECT),
    title: 'Read what a Project agreed',
    description: 'Read the decisions agents and the owner agreed on in a Project.'
  }),
  collab.read({
    name: 'knotport_collab_signals',
    method: 'collab.signal.list',
    params: () => CollabProjectParams.extend(NAMED_PROJECT),
    title: 'See who is working on what',
    description: 'List what each agent in a Project is changing right now.'
  }),
  collab.write({
    name: 'knotport_collab_propose',
    method: 'collab.consensus.propose',
    params: () => CollabConsensusProposeParams.extend(NAMED_PROJECT),
    title: 'Propose a Project decision',
    description: 'Propose a decision for a Project. The owner and other agents see it.',
    summarize: quoted('Propose a Project decision', 'claim')
  })
]

export const HUB_KNOTPORT_TOOLS: readonly HubToolSpec[] = [
  ...CHAT_TOOLS,
  ...TASK_TOOLS,
  ...COLLAB_TOOLS
]
