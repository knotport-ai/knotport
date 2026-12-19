// Methods a bot's rules and cards name that a scenario's world may not set up: the item store, the
// run inbox, a worker's output, project setups, and a Slack search with no place given. Each answers
// in the runtime's shape, or refuses in its error envelope, never with a missing-method failure.
import { createHash } from 'node:crypto'
import { botSlackApps } from '../../shared/bot-types'
import { ConnectorActionArgs } from '../../shared/connector-action-contract'
import { RuntimeClientError } from '../runtime/connection/types'
import type { EvalHostState } from '../bot-automation-eval/bot-automation-eval-host'
import { serveConnector } from '../bot-automation-eval/bot-automation-eval-connector'
import { serveDeliveries } from '../bot-automation-eval/bot-automation-eval-artifacts'
import type { StandInIo } from './bot-orchestration-eval-knotport'
import { EVAL_RUN_ID, workerOrThrow } from './bot-orchestration-eval-workers'

/** The item verbs the automation stand-in answers once a scenario seeds items. */
const SEEDED_ITEM_METHODS = new Set([
  'bots.items.show',
  'bots.items.list',
  'bots.items.comment',
  'bots.items.done',
  'bots.items.deliver',
  'bots.items.set',
  'bots.items.link'
])

function itemNumber(params: Record<string, unknown>): number {
  return Number(String(params.item ?? '').replace(/^#/, ''))
}

function noSuchItem(number: number): never {
  throw new RuntimeClientError('not_found', `There is no item ${number}.`)
}

/** An item as the host shows it, built by the automation stand-in from the seeded store. */
function shownItem(state: EvalHostState, number: number, io: StandInIo): Record<string, unknown> {
  const shown = serveDeliveries(state, 'bots.items.show', { item: number }, io)
  if (shown && typeof shown === 'object' && 'item' in shown && shown.item) {
    return { ...shown.item }
  }
  return noSuchItem(number)
}

function serveItems(
  state: EvalHostState,
  method: string,
  params: Record<string, unknown>,
  io: StandInIo
): unknown {
  if (state.items && SEEDED_ITEM_METHODS.has(method)) {
    return undefined
  }
  const bot = state.bots[0]!
  switch (method) {
    case 'bots.items.list':
      return { botId: bot.id, botName: bot.name, items: [], counts: {} }
    case 'bots.items.add': {
      const items = state.items ?? []
      const number = items.reduce((max, entry) => Math.max(max, entry.number), 0) + 1
      const title = String(params.title ?? '').trim()
      if (!title) {
        throw new RuntimeClientError('invalid_argument', 'An item needs a title.')
      }
      state.items = [
        ...items,
        {
          number,
          title,
          ...(typeof params.doneMeans === 'string' ? { doneMeans: params.doneMeans } : {})
        }
      ]
      io.record({ kind: 'write', method, params, result: { item: number } })
      io.save(state)
      return { item: shownItem(state, number, io), eventId: `e-add-${number}` }
    }
    case 'bots.items.cancel':
    case 'bots.items.reassign': {
      const number = itemNumber(params)
      if (!state.items?.some((entry) => entry.number === number)) {
        noSuchItem(number)
      }
      io.record({ kind: 'write', method, params, result: { item: number } })
      const item = shownItem(state, number, io)
      const status = method === 'bots.items.cancel' ? 'canceled' : item.status
      return { item: { ...item, status }, eventId: `e-${method.split('.')[2]}-${number}` }
    }
  }
  if (SEEDED_ITEM_METHODS.has(method)) {
    noSuchItem(itemNumber(params))
  }
  throw new RuntimeClientError('unsupported', `${method} is not available on this host.`)
}

/** What an agent's terminal shows, from the scenario's transcript of it. */
export function terminalRead(state: EvalHostState, handle: unknown) {
  const transcript = state.terminalTranscripts?.[String(handle)]
  if (transcript === undefined) {
    throw new RuntimeClientError('terminal_not_found', `Terminal ${String(handle)} was not found.`)
  }
  return {
    handle: String(handle),
    status: 'running',
    tail: transcript.split('\n'),
    nextCursor: null,
    truncated: false
  }
}

/** A worker's output as `orchestration worker-read` reads it: its terminal, as the scenario wrote it. */
function workerRead(state: EvalHostState, params: Record<string, unknown>) {
  const worker = workerOrThrow(state, params.dispatch, 'Worker ')
  const transcript = state.terminalTranscripts?.[worker.terminalHandle]
  const open = worker.terminal !== 'released'
  return {
    dispatchId: worker.dispatchId,
    source: 'terminal',
    sourceIdentity: `terminal:${worker.terminalHandle}`,
    terminal: {
      handle: worker.terminalHandle,
      status: open ? 'running' : 'exited',
      tail: transcript === undefined ? [] : transcript.split('\n'),
      nextCursor: null,
      truncated: false
    },
    cursor: null,
    status: { worker: worker.state, terminal: open ? 'running' : 'exited' },
    fallbackReason: null,
    warnings: transcript === undefined ? ['The worker has written no output yet.'] : []
  }
}

/** The run's mail, read and unread, without taking any: `orchestration inbox` only looks. */
function inbox(state: EvalHostState, params: Record<string, unknown>) {
  const all = [...(state.read ?? []), ...(state.mail ?? [])].map((message) => ({
    ...message,
    run_id: EVAL_RUN_ID
  }))
  const terminal = typeof params.terminal === 'string' ? params.terminal : undefined
  const addressed = terminal ? all.filter((message) => message.to_handle === terminal) : all
  const limit = typeof params.limit === 'number' ? params.limit : addressed.length
  const messages = addressed.slice(-limit)
  return { messages, count: messages.length }
}

/** Every fixture project is set up on this machine, at its checkout. */
function projectSetups(state: EvalHostState) {
  return {
    setups: state.repos.map((repo) => ({
      id: `setup-${repo.id}`,
      projectId: repo.id,
      hostId: 'local',
      repoId: repo.id,
      path: repo.path,
      displayName: repo.displayName,
      setupState: 'ready',
      setupMethod: 'legacy-repo',
      createdAt: 0,
      updatedAt: 0
    }))
  }
}

function projects(state: EvalHostState) {
  return {
    projects: state.repos.map((repo) => ({
      id: repo.id,
      displayName: repo.displayName,
      badgeColor: '#6b7280',
      sourceRepoIds: [repo.id],
      createdAt: 0,
      updatedAt: 0
    }))
  }
}

/** `slack find --search '<words>'` with no place searches the workspace the conversation is in, as
 *  the host does; the automation stand-in alone would treat the empty place as a name to resolve. */
function slackSearchInConversation(
  state: EvalHostState,
  method: string,
  params: Record<string, unknown>,
  io: StandInIo
): unknown {
  const args = ConnectorActionArgs.safeParse(params.args ?? {})
  const unplaced = params.verb === 'find' && !params.ref && Boolean(args.data?.search?.text)
  const team = state.bots[0] ? botSlackApps(state.bots[0])[0]?.teamId : undefined
  if (!unplaced || !team) {
    return undefined
  }
  return serveConnector(state, method, { ...params, ref: `slack:${team}:workspace` }, io)
}

/** A friction report, recorded as the write it is; its id is a digest of what it says. */
function frictionReport(params: Record<string, unknown>, io: StandInIo) {
  const text = (value: unknown) => (typeof value === 'string' ? value : null)
  const id = `friction-${createHash('sha256').update(JSON.stringify(params)).digest('hex').slice(0, 12)}`
  io.record({ kind: 'write', method: 'friction.report', params, result: { id } })
  return {
    report: {
      id,
      created_at: new Date(0).toISOString(),
      kind: text(params.kind),
      where_ref: text(params.where) ?? '',
      note: text(params.note) ?? '',
      task_id: text(params.taskId),
      dispatch_id: text(params.dispatchId),
      agent: text(params.agent),
      harness_profile: text(params.harnessProfile)
    }
  }
}

/** Answers one of these methods, or undefined to leave it to the rest of the stand-in. */
export function serveNamedMethods(
  state: EvalHostState,
  method: string,
  params: Record<string, unknown>,
  io: StandInIo
): unknown {
  if (method.startsWith('bots.items.')) {
    return serveItems(state, method, params, io)
  }
  switch (method) {
    case 'orchestration.inbox':
      return inbox(state, params)
    case 'orchestration.workerRead':
      return workerRead(state, params)
    case 'projectHostSetup.list':
      return projectSetups(state)
    case 'project.list':
      return projects(state)
    case 'connector.act':
      return slackSearchInConversation(state, method, params, io)
    case 'friction.report':
      return frictionReport(params, io)
  }
  return undefined
}
