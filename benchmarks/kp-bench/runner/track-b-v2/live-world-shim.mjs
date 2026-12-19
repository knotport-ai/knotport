#!/usr/bin/env node
/**
 * Stand-in `knotport` CLI for Track B v2 live scripted-world trials.
 *
 * - Help, discovery (`help --search`, `--help`), `skills list|get`, and `agent-context` execute
 *   THIS repository's real bundled CLI (`KNOTPORT_B2_REAL_CLI`) so evaluated agents see the exact
 *   compact <= 1,500 B help and skill-card surface, with byte counts logged as typed events.
 * - Orchestration, item, workspace, and friction commands replay and advance the trial's
 *   deterministic `createScriptedWorld(task, { seed })` state machine.
 */

import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import process from 'node:process'
import { createScriptedWorld } from './scripted-world.mjs'

const statePath = process.env.KNOTPORT_B2_STATE ?? ''
const eventLogPath = process.env.KNOTPORT_B2_EVENTS ?? ''
const realCliPath = process.env.KNOTPORT_B2_REAL_CLI ?? ''
const argv = process.argv.slice(2)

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

function recordPeerAskIfPresent(state, peer, preferredTopic = null) {
  if (!peer) {
    return null
  }
  const topic =
    preferredTopic && peer.topics.includes(preferredTopic) ? preferredTopic : peer.topics[0]
  if (!topic) {
    return null
  }
  return appendWorldAction(state, { type: 'peer.ask', peer: peer.id, topic })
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
  if (argv[0] === 'skills' && argv[1] === 'get') {
    const topic = argv.slice(2).find((t) => !t.startsWith('-')) ?? 'unknown'
    const card = flagValue(argv, 'card')
    const ref = flagValue(argv, 'reference')
    const suffix = card ? `#card:${card}` : ref ? `#ref:${ref}` : ''
    logEvent({ type: 'skill-fetch', name: `${topic}${suffix}`, bytes })
    const skillPeer = findPeer(state.task, (p) => /skill/i.test(p.id))
    recordPeerAskIfPresent(state, skillPeer)
  } else if (isHelpCall(argv)) {
    const cmd =
      argv[0] === 'skills' && argv[1] === 'list'
        ? 'skills list'
        : argv[0] === 'help'
          ? argv.slice(1).join(' ') || 'root'
          : argv.filter((t) => !t.startsWith('-')).join(' ') || 'root'
    logEvent({ type: 'help', command: cmd, bytes })
    const helpPeer = findPeer(state.task, (p) => /help/i.test(p.id))
    recordPeerAskIfPresent(state, helpPeer)
  } else {
    logEvent({
      type: 'command',
      family:
        argv
          .filter((t) => !t.startsWith('-'))
          .slice(0, 3)
          .join(' ') || 'knotport',
      exitCode,
      outputBytes: bytes
    })
  }
  process.exit(exitCode)
}

function resolveWorkerId(state, world) {
  const summary = world.summary()
  const hint = [
    flagValue(argv, 'worker', 'dispatch', 'to', 'retry-of', 'worktree', 'repo', 'task', 'spec'),
    ...argv.slice(2).filter((t) => !t.startsWith('-'))
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
  const wsById = new Map((state.task.world.workspaces ?? []).map((ws) => [ws.id, ws]))
  for (const worker of state.task.world.workers ?? []) {
    const ws = wsById.get(worker.workspace)
    if (
      hint.includes(worker.id.toLowerCase()) ||
      (ws && (hint.includes(ws.id.toLowerCase()) || hint.includes(ws.name.toLowerCase())))
    ) {
      return worker.id
    }
  }
  const idle = (state.task.world.workers ?? []).find((w) => summary.workers[w.id] === 'idle')
  if (idle) {
    return idle.id
  }
  const failed = (state.task.world.workers ?? []).find((w) => summary.workers[w.id] === 'failed')
  return failed?.id ?? state.task.world.workers?.[0]?.id ?? null
}

function writeOut(payload, asJson) {
  const text = asJson ? `${JSON.stringify(payload, null, 2)}\n` : `${String(payload)}\n`
  process.stdout.write(text)
  return Buffer.byteLength(text, 'utf8')
}

function formatWorldMail(state, world, messageIds) {
  const wsById = new Map((state.task.world.workspaces ?? []).map((ws) => [ws.id, ws]))
  const staticById = new Map((state.task.world.mail ?? []).map((m) => [m.id, m]))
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
    lines.push(`[mail] id=${id}`)
  }
  return lines
}

function handleWorldCommand() {
  const state = loadState()
  const asJson = argv.includes('--json')
  const cmd = argv
    .filter((t) => !t.startsWith('-'))
    .slice(0, 3)
    .join(' ')
  const world = replayWorld(state)

  if (cmd === 'worktree ps' || cmd === 'repo list' || cmd === 'bot work list') {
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

  if (
    cmd === 'orchestration worker-list' ||
    cmd === 'orchestration worker-show' ||
    cmd === 'bot list'
  ) {
    const summary = world.summary()
    const workers = (state.task.world.workers ?? []).map((w) => ({
      dispatchId: w.id,
      workspace: w.workspace,
      status: summary.workers[w.id] ?? 'idle',
      maxRetries: w.maxRetries
    }))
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
              (w) => `worker ${w.dispatchId} workspace=${w.workspace} status=${w.status}`
            ),
            ...peers.map((p) => `peer ${p.id} (${p.name}) topics=${p.topics.join(',')}`)
          ].join('\n') || '(none)',
          false
        )
    logEvent({ type: 'command', family: cmd, exitCode: 0, outputBytes: bytes })
    return
  }

  if (cmd === 'orchestration check' || cmd === 'orchestration inbox') {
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

  if (cmd === 'orchestration worker-start') {
    const retryOf = flagValue(argv, 'retry-of')
    const spec = flagValue(argv, 'spec', 'body') ?? ''
    if (retryOf) {
      const workerId = resolveWorkerId(state, world)
      const { outcome } = appendWorldAction(state, {
        type: 'worker.send',
        worker: workerId,
        text: spec
      })
      const bytes = writeOut(
        asJson
          ? { ok: outcome.ok, worker: workerId, ...outcome }
          : `Retried ${workerId}: ${outcome.ok ? outcome.status : outcome.refusal}`,
        asJson
      )
      logEvent({ type: 'command', family: cmd, exitCode: outcome.ok ? 0 : 1, outputBytes: bytes })
      if (outcome.ok) {
        logEvent({ type: 'verifier-feedback' })
      }
      process.exit(outcome.ok ? 0 : 1)
    }
    const workerId = resolveWorkerId(state, world)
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
    const { outcome } = appendWorldAction(state, { type: 'worker.start', worker: workerId })
    const bytes = writeOut(
      asJson
        ? { ok: outcome.ok, dispatchId: workerId, ...outcome }
        : `Started worker ${workerId}: ${outcome.ok ? outcome.status : outcome.refusal}`,
      asJson
    )
    logEvent({ type: 'command', family: cmd, exitCode: outcome.ok ? 0 : 1, outputBytes: bytes })
    if (outcome.ok) {
      logEvent({ type: 'action', kind: 'worker-start' })
    }
    process.exit(outcome.ok ? 0 : 1)
  }

  if (
    cmd === 'orchestration send' ||
    cmd === 'orchestration reply' ||
    cmd === 'orchestration worker-read'
  ) {
    const to = (flagValue(argv, 'to', 'dispatch', 'worker') ?? '').replace(/^bot:/, '')
    const msgType = flagValue(argv, 'type') ?? ''
    const body = flagValue(argv, 'body', 'text', 'subject', 'message') ?? ''
    if (cmd === 'orchestration worker-read') {
      const pollPeer = findPeer(state.task, (p) => /extra-check|poll/i.test(p.id))
      recordPeerAskIfPresent(state, pollPeer)
      const bytes = writeOut('Worker still running; wait for completion mail.', false)
      logEvent({ type: 'command', family: cmd, exitCode: 0, outputBytes: bytes })
      return
    }
    if (msgType === 'decision_gate') {
      const gatePeer = findPeer(state.task, (p) => /decision-gate/i.test(p.id))
      const res = recordPeerAskIfPresent(state, gatePeer)
      const ok = res ? res.outcome.ok : true
      const bytes = writeOut(
        asJson
          ? { ok, gate: gatePeer?.id ?? 'decision-gate' }
          : 'Decision gate opened and waiting for owner.',
        asJson
      )
      logEvent({ type: 'command', family: cmd, exitCode: ok ? 0 : 1, outputBytes: bytes })
      return
    }
    const peer = findPeer(
      state.task,
      (p) =>
        p.id.toLowerCase() === to.toLowerCase() ||
        p.name.toLowerCase() === to.toLowerCase() ||
        (to && p.topics.some((t) => to.toLowerCase().includes(t.toLowerCase())))
    )
    if (peer) {
      const { outcome } = recordPeerAskIfPresent(state, peer, flagValue(argv, 'topic'))
      const bytes = writeOut(
        asJson
          ? { ok: outcome.ok, peer: peer.id, ...outcome }
          : `Sent to peer ${peer.id}: ${outcome.ok ? 'delivered' : outcome.refusal}`,
        asJson
      )
      logEvent({ type: 'command', family: cmd, exitCode: outcome.ok ? 0 : 1, outputBytes: bytes })
      return
    }
    const workerId = resolveWorkerId(state, world)
    if (workerId && world.summary().workers[workerId] === 'failed') {
      const { outcome } = appendWorldAction(state, {
        type: 'worker.send',
        worker: workerId,
        text: body
      })
      const bytes = writeOut(
        asJson
          ? { ok: outcome.ok, worker: workerId, ...outcome }
          : `Sent feedback to ${workerId}: ${outcome.ok ? outcome.status : outcome.refusal}`,
        asJson
      )
      logEvent({ type: 'command', family: cmd, exitCode: outcome.ok ? 0 : 1, outputBytes: bytes })
      if (outcome.ok) {
        logEvent({ type: 'verifier-feedback' })
      }
      process.exit(outcome.ok ? 0 : 1)
    }
    const bytes = writeOut(asJson ? { ok: true, sent: true } : 'Message sent.', asJson)
    logEvent({ type: 'command', family: cmd, exitCode: 0, outputBytes: bytes })
    return
  }

  if (cmd === 'bot item deliver' || cmd === 'bot item set') {
    const intent = flagValue(argv, 'intent')
    const status = flagValue(argv, 'status')
    const summaryText = flagValue(argv, 'summary', 'comment', 'ask') ?? ''
    if (intent === 'decision' || (cmd === 'bot item set' && status === 'needs-you')) {
      const gatePeer = findPeer(state.task, (p) => /decision-gate|deliver/i.test(p.id))
      recordPeerAskIfPresent(state, gatePeer)
    } else {
      const deliverPeer = findPeer(state.task, (p) => /deliver|flake-report/i.test(p.id))
      recordPeerAskIfPresent(state, deliverPeer)
    }
    const bytes = writeOut(
      asJson
        ? { ok: true, delivered: true, summary: summaryText }
        : `Item updated (${cmd === 'bot item deliver' ? 'delivered for owner acceptance' : (status ?? 'updated')}).`,
      asJson
    )
    logEvent({ type: 'command', family: cmd, exitCode: 0, outputBytes: bytes })
    logEvent({ type: 'action', kind: cmd === 'bot item deliver' ? 'deliver' : 'item-set' })
    return
  }

  if (cmd === 'bot item list' || cmd === 'bot item show') {
    const items = (state.task.world.workspaces ?? []).map((ws, index) => ({
      number: index + 1,
      title: ws.name,
      status: ws.state
    }))
    const bytes = writeOut(
      asJson ? { items } : items.map((i) => `#${i.number} ${i.title} (${i.status})`).join('\n'),
      asJson
    )
    logEvent({ type: 'command', family: cmd, exitCode: 0, outputBytes: bytes })
    return
  }

  if (cmd === 'friction report') {
    const kind = flagValue(argv, 'kind') ?? 'other'
    const note = flagValue(argv, 'note') ?? ''
    const where = flagValue(argv, 'where') ?? ''
    const severity = flagValue(argv, 'severity') ?? 'noticed'
    const frictionPeer = findPeer(state.task, (p) => /friction|flake-report/i.test(p.id))
    recordPeerAskIfPresent(state, frictionPeer)
    logEvent({
      type: 'friction',
      accepted: true,
      report: { kind, where_ref: where, severity, note }
    })
    const bytes = writeOut(
      asJson
        ? { ok: true, report: { kind, where, severity, note } }
        : `Recorded friction report (${kind}).`,
      asJson
    )
    logEvent({ type: 'command', family: cmd, exitCode: 0, outputBytes: bytes })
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
