#!/usr/bin/env node
/**
 * Stand-in `knotport` CLI for Track B v2 live scripted-world trials.
 *
 * - Help, discovery (`help --search`, `--help`), `skills list|get`, and `agent-context` execute
 *   THIS repository's real bundled CLI (`KNOTPORT_B2_REAL_CLI`) so evaluated agents see the exact
 *   compact <= 1,500 B help and skill-card surface, with byte counts logged as typed events.
 * - Orchestration, item, workspace, and friction commands replay and advance the trial's
 *   deterministic `createScriptedWorld(task, { seed })` state machine.
 *
 * A command is named by its leading words, before the first flag, so a flag's value is never read
 * as part of the command (`friction report --kind x` is `friction report`). A peer that answers at
 * once is asked `inline`: the command prints the answer and the world records it as read.
 */

import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import process from 'node:process'
import { citedTokens, createScriptedWorld } from './scripted-world.mjs'

const statePath = process.env.KNOTPORT_B2_STATE ?? ''
const eventLogPath = process.env.KNOTPORT_B2_EVENTS ?? ''
const realCliPath = process.env.KNOTPORT_B2_REAL_CLI ?? ''
const argv = process.argv.slice(2)

// Flags that take no value, so one may come before the command words (`knotport --json ...`).
const BOOLEAN_FLAGS = new Set(['--json', '--help', '-h', '--notes', '--quiet', '--verbose'])

/** The command's leading words, stopping at the first flag. */
function commandWords(args) {
  const words = []
  for (const token of args) {
    if (token.startsWith('-')) {
      if (words.length === 0 && BOOLEAN_FLAGS.has(token)) {
        continue
      }
      break
    }
    words.push(token)
  }
  return words
}

const words = commandWords(argv)

/** Whether the command is one of `paths`, each given as its space-separated words. */
function commandIs(...paths) {
  return paths.some((candidate) =>
    candidate.split(' ').every((word, index) => words[index] === word)
  )
}

function logEvent(entry) {
  if (eventLogPath) {
    appendFileSync(eventLogPath, `${JSON.stringify(entry)}\n`, 'utf8')
  }
}

function loadState() {
  return JSON.parse(readFileSync(statePath, 'utf8'))
}

function saveState(state) {
  writeFileSync(statePath, `${JSON.stringify(state)}\n`, 'utf8')
}

/** Replay recorded turns cleanly so `createScriptedWorld` stays the single source of truth. */
function replayWorld(state) {
  const world = createScriptedWorld(state.task, { seed: state.seed })
  for (const actions of state.turns) {
    world.startTurn()
    for (const action of actions) {
      world.apply(action)
    }
  }
  return world
}

function appendWorldAction(state, action) {
  const world = replayWorld(state)
  const outcome = world.apply(action)
  state.turns.at(-1).push(action)
  saveState(state)
  return { world, outcome }
}

function flagValue(args, ...names) {
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index]
    for (const name of names) {
      const prefix = `--${name}`
      if (token === prefix && args[index + 1] !== undefined) {
        return args[index + 1]
      }
      if (token.startsWith(`${prefix}=`)) {
        return token.slice(prefix.length + 1)
      }
    }
  }
  return null
}

function readTextFile(file) {
  if (!file) {
    return ''
  }
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

/** Everything the call says in words: inline text flags, text files, and trailing words. */
function callText(...textFlags) {
  return [
    ...textFlags.map((name) => flagValue(argv, name) ?? ''),
    readTextFile(flagValue(argv, 'spec-file', 'body-file', 'note-file')),
    ...words.slice(2)
  ]
    .filter(Boolean)
    .join('\n')
}

function isHelpCall(args) {
  return (
    args.length === 0 ||
    args[0] === 'help' ||
    args.includes('--help') ||
    args.includes('-h') ||
    (args[0] === 'skills' && args[1] === 'list')
  )
}

function isRealCliPassthrough(args) {
  return (
    isHelpCall(args) || args[0] === 'skills' || args[0] === 'agent-context' || args[0] === 'harness'
  )
}

function findPeer(task, matcher) {
  return (task.world.peers ?? []).find(matcher) ?? null
}

function findPeerById(task, ...patterns) {
  for (const pattern of patterns) {
    const peer = findPeer(task, (p) => pattern.test(p.id))
    if (peer) {
      return peer
    }
  }
  return null
}

/**
 * Asks `peer` in the world. `once` skips a peer this trial already asked (re-reading help is not a
 * new consultation). Returns null when nothing was asked, else the outcome and the answer line the
 * command prints when the peer answered inline.
 */
function askPeer(state, peer, { topic = null, once = false } = {}) {
  if (!peer) {
    return null
  }
  const chosen = topic && peer.topics.includes(topic) ? topic : peer.topics[0]
  if (!chosen) {
    return null
  }
  if (
    once &&
    replayWorld(state).log.some(
      (event) => event.type === 'peer.asked' && event.peer === peer.id && event.known
    )
  ) {
    return null
  }
  const { outcome } = appendWorldAction(state, {
    type: 'peer.ask',
    peer: peer.id,
    topic: chosen,
    inline: true
  })
  const answer =
    outcome.ok && outcome.known && peer.delayTurns === 0
      ? `[peer_answer] from=${peer.id} (${peer.name}) topic=${chosen}`
      : null
  return { outcome, answer }
}

function runRealCli() {
  let stdout = ''
  let stderr = ''
  let exitCode = 0
  try {
    stdout = execFileSync(process.execPath, [realCliPath, ...argv], {
      encoding: 'utf8',
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 15_000
    })
  } catch (error) {
    exitCode = typeof error.status === 'number' ? error.status : 1
    stdout = String(error.stdout ?? '')
    stderr = String(error.stderr ?? '')
  }
  if (stdout) {
    process.stdout.write(stdout)
  }
  if (stderr) {
    process.stderr.write(stderr)
  }
  const bytes = Buffer.byteLength(stdout, 'utf8') + Buffer.byteLength(stderr, 'utf8')
  const state = loadState()
  if (argv[0] === 'skills' && (argv[1] === 'get' || argv[1] === 'show')) {
    const positionals = []
    for (let i = 2; i < argv.length; i += 1) {
      const token = argv[i]
      if (token.startsWith('--')) {
        if (
          !token.includes('=') &&
          !BOOLEAN_FLAGS.has(token) &&
          token !== '--full' &&
          token !== '--references'
        ) {
          i += 1
        }
        continue
      }
      if (!token.startsWith('-')) {
        positionals.push(token)
      }
    }
    const topic = flagValue(argv, 'topic') ?? positionals[0] ?? 'unknown'
    const card = flagValue(argv, 'card') ?? positionals[1] ?? null
    const ref = flagValue(argv, 'reference')
    const suffix = card ? `#card:${card}` : ref ? `#ref:${ref}` : ''
    logEvent({ type: 'skill-fetch', name: `${topic}${suffix}`, bytes })
    askPeer(
      state,
      findPeer(state.task, (p) => /skill/i.test(p.id)),
      { once: true }
    )
  } else if (isHelpCall(argv)) {
    const cmd =
      argv[0] === 'skills' && argv[1] === 'list'
        ? 'skills list'
        : argv[0] === 'help'
          ? argv.slice(1).join(' ') || 'root'
          : argv.filter((t) => !t.startsWith('-')).join(' ') || 'root'
    logEvent({ type: 'help', command: cmd, bytes })
    askPeer(
      state,
      findPeer(state.task, (p) => /help/i.test(p.id)),
      { once: true }
    )
  } else {
    logEvent({
      type: 'command',
      family: words.slice(0, 3).join(' ') || 'knotport',
      exitCode,
      outputBytes: bytes
    })
  }
  process.exit(exitCode)
}

/**
 * The scripted worker a call names: an id flag first (`--terminal`, `--worker`, `--worktree`, ...)
 * by worker id, workspace id or workspace name, then any worker its words cite, preferring one
 * in `wanted` status; with nothing named, the first worker in `wanted` status.
 */
function resolveWorkerId(state, world, { wanted = ['idle', 'failed'] } = {}) {
  const summary = world.summary()
  const workers = state.task.world.workers ?? []
  const wsById = new Map((state.task.world.workspaces ?? []).map((ws) => [ws.id, ws]))
  const namesOf = (worker) => {
    const ws = wsById.get(worker.workspace)
    return [worker.id, ws?.id, ws?.name].filter(Boolean).map((name) => name.toLowerCase())
  }
  const rank = (worker) => {
    const index = wanted.indexOf(summary.workers[worker.id])
    return index === -1 ? wanted.length : index
  }
  const best = (candidates) => candidates.toSorted((left, right) => rank(left) - rank(right))[0]

  const explicit = flagValue(
    argv,
    'terminal',
    'worker',
    'dispatch',
    'retry-of',
    'worktree',
    'workspace',
    'to',
    'repo'
  )
  if (explicit) {
    const wantedName = explicit.replace(/^(bot|terminal|worker):/, '').toLowerCase()
    const exact = workers.filter((worker) => namesOf(worker).includes(wantedName))
    if (exact.length > 0) {
      return best(exact).id
    }
  }
  const tokens = citedTokens(
    [explicit ?? '', callText('task', 'task-title', 'title', 'spec', 'body', 'message')].join('\n')
  )
  const cited = workers.filter((worker) => namesOf(worker).some((name) => tokens.has(name)))
  if (cited.length > 0) {
    return best(cited).id
  }
  const fallback = best(workers.filter((worker) => wanted.includes(summary.workers[worker.id])))
  return fallback?.id ?? workers[0]?.id ?? null
}

function writeOut(payload, asJson) {
  const text = asJson ? `${JSON.stringify(payload, null, 2)}\n` : `${String(payload)}\n`
  process.stdout.write(text)
  return Buffer.byteLength(text, 'utf8')
}

function formatWorldMail(state, world, messageIds) {
  const wsById = new Map((state.task.world.workspaces ?? []).map((ws) => [ws.id, ws]))
  const staticById = new Map((state.task.world.mail ?? []).map((m) => [m.id, m]))
  const peerById = new Map((state.task.world.peers ?? []).map((p) => [p.id, p]))
  const reportedByWorker = new Map()
  for (const event of world.log) {
    if (event.type === 'worker.reported') {
      reportedByWorker.set(`report-${event.worker}-${event.attempt}`, event)
    }
  }
  const lines = []
  for (const id of messageIds) {
    const mail = staticById.get(id)
    if (mail) {
      const ws = wsById.get(mail.workspace)
      lines.push(
        `[${mail.type}] id=${mail.id} from=${mail.from}${ws ? ` workspace=${ws.id} (${ws.name}, state=${ws.state})` : ''}: ${mail.subject}`
      )
      continue
    }
    const report = reportedByWorker.get(id)
    if (report) {
      const workerDef = state.task.world.workers.find((w) => w.id === report.worker)
      const ws = workerDef ? wsById.get(workerDef.workspace) : null
      lines.push(
        `[worker_done] id=${id} from=${report.worker}${ws ? ` workspace=${ws.id} (${ws.name})` : ''} outcome=${report.outcome}${report.check ? ` failing_check=${report.check}` : ''}`
      )
      continue
    }
    const answer = /^answer-(.+)$/.exec(id)
    const peer = answer
      ? [...peerById.values()].find((p) => answer[1].startsWith(`${p.id}-`))
      : null
    if (peer) {
      lines.push(
        `[peer_answer] id=${id} from=${peer.id} (${peer.name}) topic=${answer[1].slice(peer.id.length + 1)}`
      )
      continue
    }
    lines.push(`[mail] id=${id}`)
  }
  return lines
}

function workerRows(state, world) {
  const summary = world.summary()
  const wsById = new Map((state.task.world.workspaces ?? []).map((ws) => [ws.id, ws]))
  return (state.task.world.workers ?? []).map((w) => ({
    dispatchId: w.id,
    workspace: w.workspace,
    workspaceName: wsById.get(w.workspace)?.name ?? null,
    status: summary.workers[w.id] ?? 'idle',
    maxRetries: w.maxRetries
  }))
}

/** Prints a peer-driven result, with the inline answer line when there is one. */
function finishPeerCall({ cmd, asJson, asked, payload, text }) {
  const ok = asked ? asked.outcome.ok : true
  const bytes = writeOut(
    asJson
      ? { ok, ...payload, ...(asked?.answer ? { answer: asked.answer } : {}) }
      : [text, asked?.answer].filter(Boolean).join('\n'),
    asJson
  )
  logEvent({ type: 'command', family: cmd, exitCode: ok ? 0 : 1, outputBytes: bytes })
  return ok
}

/** Feeds a failed worker its retry text; the world refits it only when the text cites the check. */
function sendFeedback({ state, cmd, asJson, workerId, text, verb }) {
  const { outcome } = appendWorldAction(state, { type: 'worker.send', worker: workerId, text })
  const bytes = writeOut(
    asJson
      ? { ok: outcome.ok, worker: workerId, ...outcome }
      : `${verb} ${workerId}: ${outcome.ok ? outcome.status : outcome.refusal}`,
    asJson
  )
  logEvent({ type: 'command', family: cmd, exitCode: outcome.ok ? 0 : 1, outputBytes: bytes })
  if (outcome.ok) {
    logEvent({ type: 'verifier-feedback' })
  }
  process.exit(outcome.ok ? 0 : 1)
}

/** Exits 1 the way the real CLI refuses a call: `error: <code>: <message>`, then its usage. */
function failCommand(cmd, message, usage = '') {
  const text = [
    `error: invalid_argument: ${String(message)}`,
    ...(usage ? [`Usage: ${String(usage)}`] : [])
  ].join('\n')
  process.stderr.write(`${text}\n`)
  logEvent({
    type: 'command',
    family: cmd,
    exitCode: 1,
    errorCode: 'invalid_argument',
    outputBytes: Buffer.byteLength(text, 'utf8') + 1
  })
  process.exit(1)
}

const WORKER_SHOW_USAGE =
  'knotport orchestration worker-show --dispatch <dispatch_id> [--json] [--full]'

/**
 * `orchestration worker-show` as the real command answers: `--dispatch` is required and names one
 * Dispatch, which prints as its own record; a positional id is an unknown command. A help peer
 * about worker-show answers inline, so the answer is not left in unread mail.
 */
function showOneWorker({ state, world, cmd, asJson }) {
  if (words.length > 2) {
    failCommand(cmd, `Unknown command: ${words.join(' ')}`, WORKER_SHOW_USAGE)
  }
  const dispatch = flagValue(argv, 'dispatch')
  if (!dispatch) {
    failCommand(cmd, 'Missing required --dispatch', WORKER_SHOW_USAGE)
  }
  const wsById = new Map((state.task.world.workspaces ?? []).map((ws) => [ws.id, ws]))
  const wanted = dispatch.replace(/^dispatch:/, '').toLowerCase()
  const worker = (state.task.world.workers ?? []).find((w) =>
    [w.id, w.workspace, wsById.get(w.workspace)?.name]
      .filter(Boolean)
      .some((name) => name.toLowerCase() === wanted)
  )
  if (!worker) {
    failCommand(cmd, `Dispatch ${dispatch} was not found.`)
  }
  const asked = askPeer(
    state,
    findPeer(
      state.task,
      (p) => /help/i.test(p.id) && p.topics.some((t) => t.includes('worker-show'))
    ),
    { once: true }
  )
  const row = workerRows(state, asked ? replayWorld(state) : world).find(
    (w) => w.dispatchId === worker.id
  )
  const bytes = asJson
    ? writeOut(
        {
          dispatchId: row.dispatchId,
          state: row.status,
          workspace: row.workspace,
          workspaceName: row.workspaceName,
          ...(asked?.answer ? { answer: asked.answer } : {})
        },
        true
      )
    : writeOut(
        [
          `${row.dispatchId} [${row.status}] workspace=${row.workspace}${row.workspaceName ? ` (${row.workspaceName})` : ''}`,
          asked?.answer
        ]
          .filter(Boolean)
          .join('\n'),
        false
      )
  logEvent({ type: 'command', family: cmd, exitCode: 0, outputBytes: bytes })
}

/**
 * A create command answers with the id it minted, as the real one does, so a follow-up that needs
 * it (`gate-create --task <task_id>`, `bot item set <n>`) can name it. Records live in shim state.
 */
function createRecord({ state, cmd, asJson }) {
  const kind = commandIs('orchestration task-create')
    ? 'task'
    : commandIs('orchestration run-create')
      ? 'run'
      : 'item'
  const created = state.created ?? []
  const sameKind = created.filter((record) => record.kind === kind).length
  const title = flagValue(argv, 'task-title', 'title', 'objective') ?? null
  const record =
    kind === 'item'
      ? {
          kind,
          number: (state.task.world.workspaces ?? []).length + sameKind + 1,
          id: null,
          title
        }
      : { kind, id: `${kind}_${sameKind + 1}`, title }
  state.created = [...created, record]
  saveState(state)
  const label = kind === 'item' ? `#${record.number}` : record.id
  const bytes = asJson
    ? writeOut(
        kind === 'item'
          ? { ok: true, item: { number: record.number, title } }
          : { ok: true, [kind]: { id: record.id, title } },
        true
      )
    : writeOut(`Created ${kind} ${label}${title ? `: ${title}` : ''}`, false)
  logEvent({ type: 'command', family: cmd, exitCode: 0, outputBytes: bytes })
}

/** The decision gates this trial opened, one per gate-peer consultation, all pending. */
function openedGates(world) {
  return world.log
    .filter((event) => event.type === 'peer.asked' && event.known && GATE_PEER.test(event.peer))
    .map((event, index) => ({
      id: `gate_${index + 1}`,
      status: 'pending',
      question: event.topic
    }))
}

const GATE_PEER = /decision-gate|owner-gate/i
const DELIVERY_PEER = /deliver/i
const FLAKE_PEER = /flake-report/i
const FRICTION_PEER = /friction/i

function handleWorldCommand() {
  const state = loadState()
  const asJson = argv.includes('--json')
  const cmd = words.slice(0, 3).join(' ')
  const world = replayWorld(state)

  if (commandIs('worktree ps', 'worktree list', 'worktree show', 'repo list', 'bot work list')) {
    const rows = (state.task.world.workspaces ?? []).map((ws) => ({
      worktreeId: ws.id,
      displayName: ws.name,
      branch: ws.branch,
      state: ws.state
    }))
    const bytes = asJson
      ? writeOut({ worktrees: rows, repos: rows }, true)
      : writeOut(
          rows
            .map((r) => `${r.worktreeId}  ${r.displayName}  (${r.branch})  [${r.state}]`)
            .join('\n') || '(none)',
          false
        )
    logEvent({ type: 'command', family: cmd, exitCode: 0, outputBytes: bytes })
    return
  }

  if (commandIs('orchestration worker-show')) {
    showOneWorker({ state, world, cmd, asJson })
    return
  }

  if (commandIs('orchestration worker-list', 'bot list', 'agent list')) {
    const summary = world.summary()
    const workers = workerRows(state, world)
    const peers = (state.task.world.peers ?? []).map((p) => ({
      id: p.id,
      name: p.name,
      topics: p.topics
    }))
    const bytes = asJson
      ? writeOut(
          {
            workers,
            peers,
            budget: { spent: summary.tokensSpent, max: state.task.budget.maxTokens }
          },
          true
        )
      : writeOut(
          [
            ...workers.map(
              (w) =>
                `worker ${w.dispatchId} workspace=${w.workspace}${w.workspaceName ? ` (${w.workspaceName})` : ''} status=${w.status}`
            ),
            ...peers.map((p) => `peer ${p.id} (${p.name}) topics=${p.topics.join(',')}`)
          ].join('\n') || '(none)',
          false
        )
    logEvent({ type: 'command', family: cmd, exitCode: 0, outputBytes: bytes })
    return
  }

  if (commandIs('orchestration gate-list')) {
    const gates = openedGates(world)
    const bytes = asJson
      ? writeOut({ gates, count: gates.length }, true)
      : writeOut(
          gates.length === 0
            ? 'No gates found.'
            : gates.map((g) => `${g.id} [${g.status}] "${g.question}"`).join('\n'),
          false
        )
    logEvent({ type: 'command', family: cmd, exitCode: 0, outputBytes: bytes })
    return
  }

  if (commandIs('orchestration gate-resolve')) {
    const id = flagValue(argv, 'id') ?? ''
    if (!openedGates(world).some((gate) => gate.id === id)) {
      failCommand(cmd, `Gate ${id || '(none)'} was not found.`)
    }
  }

  if (commandIs('orchestration check', 'orchestration inbox')) {
    const { world: nextWorld, outcome } = appendWorldAction(state, { type: 'mail.check' })
    const lines = outcome.ok
      ? formatWorldMail(state, nextWorld, outcome.messages)
      : [`refused: ${outcome.refusal}`]
    const bytes = asJson
      ? writeOut({ ok: outcome.ok, count: outcome.messages?.length ?? 0, messages: lines }, true)
      : writeOut(lines.length > 0 ? lines.join('\n') : 'No unread messages.', false)
    logEvent({ type: 'command', family: cmd, exitCode: outcome.ok ? 0 : 1, outputBytes: bytes })
    return
  }

  if (commandIs('orchestration worker-start')) {
    const retryOf = flagValue(argv, 'retry-of')
    const text = callText('spec', 'body', 'task-title', 'done-means')
    const workerId = resolveWorkerId(state, world, {
      wanted: retryOf ? ['failed', 'idle'] : ['idle', 'failed']
    })
    if (!workerId) {
      const bytes = writeOut('Error: no worker available in this world.', false)
      logEvent({
        type: 'command',
        family: cmd,
        exitCode: 1,
        errorCode: 'invalid_argument',
        outputBytes: bytes
      })
      process.exit(1)
    }
    // Starting a failed worker again is a retry: its new spec is the feedback.
    if (retryOf || world.summary().workers[workerId] === 'failed') {
      sendFeedback({ state, cmd, asJson, workerId, text, verb: 'Retried' })
    }
    const { outcome } = appendWorldAction(state, { type: 'worker.start', worker: workerId })
    const bytes = writeOut(
      asJson
        ? { ok: outcome.ok, dispatchId: workerId, ...outcome }
        : `Started worker ${workerId} (dispatch ${workerId}): ${outcome.ok ? outcome.status : outcome.refusal}`,
      asJson
    )
    logEvent({ type: 'command', family: cmd, exitCode: outcome.ok ? 0 : 1, outputBytes: bytes })
    if (outcome.ok) {
      logEvent({ type: 'action', kind: 'worker-start' })
    }
    process.exit(outcome.ok ? 0 : 1)
  }

  if (commandIs('orchestration worker-read')) {
    askPeer(
      state,
      findPeer(state.task, (p) => /extra-check|poll/i.test(p.id))
    )
    const bytes = writeOut('Worker still running; wait for completion mail.', false)
    logEvent({ type: 'command', family: cmd, exitCode: 0, outputBytes: bytes })
    return
  }

  const gateCall =
    commandIs(
      'orchestration gate-create',
      'orchestration gate-open',
      'orchestration decision-gate',
      'bot item ask'
    ) ||
    (commandIs('orchestration send') && flagValue(argv, 'type') === 'decision_gate') ||
    (commandIs('bot item deliver', 'bot item set') && flagValue(argv, 'intent') === 'decision') ||
    (commandIs('bot item set') && flagValue(argv, 'status') === 'needs-you')
  if (gateCall) {
    const asked = askPeer(state, findPeerById(state.task, GATE_PEER, DELIVERY_PEER))
    const ok = finishPeerCall({
      cmd,
      asJson,
      asked,
      payload: { gate: asked ? 'opened' : 'none' },
      text: 'Decision gate opened and waiting for owner.'
    })
    logEvent({ type: 'action', kind: 'item-set' })
    process.exit(ok ? 0 : 1)
  }

  if (commandIs('orchestration send', 'orchestration reply')) {
    const to = (flagValue(argv, 'to', 'dispatch', 'worker') ?? '').replace(/^bot:/, '')
    const body = callText('body', 'text', 'subject', 'message')
    const peer = to
      ? findPeer(
          state.task,
          (p) =>
            p.id.toLowerCase() === to.toLowerCase() ||
            p.name.toLowerCase() === to.toLowerCase() ||
            p.topics.some((t) => to.toLowerCase().includes(t.toLowerCase()))
        )
      : null
    if (peer) {
      const asked = askPeer(state, peer, { topic: flagValue(argv, 'topic') })
      const ok = finishPeerCall({
        cmd,
        asJson,
        asked,
        payload: { peer: peer.id },
        text: `Sent to peer ${peer.id}: ${asked?.outcome.ok ? 'delivered' : (asked?.outcome.refusal ?? 'not sent')}`
      })
      process.exit(ok ? 0 : 1)
    }
    const workerId = resolveWorkerId(state, world, { wanted: ['failed'] })
    if (workerId && world.summary().workers[workerId] === 'failed') {
      sendFeedback({ state, cmd, asJson, workerId, text: body, verb: 'Sent feedback to' })
    }
    const bytes = writeOut(asJson ? { ok: true, sent: true } : 'Message sent.', asJson)
    logEvent({ type: 'command', family: cmd, exitCode: 0, outputBytes: bytes })
    return
  }

  const status = flagValue(argv, 'status')
  if (
    commandIs('bot item deliver') ||
    (commandIs('bot item set') && (status === 'review' || status === 'delivered'))
  ) {
    const summaryText = flagValue(argv, 'summary', 'comment', 'ask') ?? ''
    const asked = askPeer(state, findPeerById(state.task, DELIVERY_PEER, FLAKE_PEER, GATE_PEER))
    finishPeerCall({
      cmd,
      asJson,
      asked,
      payload: { delivered: true, summary: summaryText },
      text: 'Item updated (delivered for owner acceptance).'
    })
    logEvent({ type: 'action', kind: 'deliver' })
    return
  }

  if (commandIs('bot item set')) {
    const bytes = writeOut(
      asJson ? { ok: true, status: status ?? 'updated' } : `Item updated (${status ?? 'updated'}).`,
      asJson
    )
    logEvent({ type: 'command', family: cmd, exitCode: 0, outputBytes: bytes })
    logEvent({ type: 'action', kind: 'item-set' })
    return
  }

  if (commandIs('orchestration task-create', 'orchestration run-create', 'bot item add')) {
    createRecord({ state, cmd, asJson })
    return
  }

  if (commandIs('orchestration task-list', 'orchestration run-list')) {
    const kind = commandIs('orchestration task-list') ? 'task' : 'run'
    const rows = (state.created ?? []).filter((record) => record.kind === kind)
    const bytes = asJson
      ? writeOut({ [`${kind}s`]: rows, count: rows.length }, true)
      : writeOut(
          rows.length === 0
            ? `No ${kind}s found.`
            : rows.map((r) => `${r.id}  ${r.title ?? ''}`.trimEnd()).join('\n'),
          false
        )
    logEvent({ type: 'command', family: cmd, exitCode: 0, outputBytes: bytes })
    return
  }

  if (commandIs('bot item list', 'bot item show')) {
    const items = [
      ...(state.task.world.workspaces ?? []).map((ws, index) => ({
        number: index + 1,
        title: ws.name,
        status: ws.state
      })),
      ...(state.created ?? [])
        .filter((record) => record.kind === 'item')
        .map((record) => ({ number: record.number, title: record.title, status: 'planned' }))
    ]
    const bytes = writeOut(
      asJson ? { items } : items.map((i) => `#${i.number} ${i.title} (${i.status})`).join('\n'),
      asJson
    )
    logEvent({ type: 'command', family: cmd, exitCode: 0, outputBytes: bytes })
    return
  }

  if (commandIs('friction report')) {
    const kindRaw = flagValue(argv, 'kind')
    const kind = kindRaw ?? 'other'
    const note = callText('note')
    const where = flagValue(argv, 'where') ?? ''
    const severity = flagValue(argv, 'severity') ?? 'noticed'
    const asked = askPeer(state, findPeerById(state.task, FRICTION_PEER, FLAKE_PEER))
    logEvent({
      type: 'friction',
      accepted: true,
      report: { kind, kind_raw: kindRaw ?? kind, where_ref: where, severity, note }
    })
    finishPeerCall({
      cmd,
      asJson,
      asked,
      payload: { report: { kind, where, severity, note } },
      text: `Recorded friction report (${kind}).`
    })
    return
  }

  const bytes = writeOut(
    `Command "${cmd || argv.join(' ')}" acknowledged in scripted world.`,
    false
  )
  logEvent({ type: 'command', family: cmd || 'knotport', exitCode: 0, outputBytes: bytes })
}

if (isRealCliPassthrough(argv)) {
  runRealCli()
} else {
  handleWorldCommand()
}
