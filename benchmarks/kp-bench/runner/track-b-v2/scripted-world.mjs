/**
 * Deterministic scripted world for Track B v2 tasks.
 *
 * The world plays the host around the agent under test as four small state machines: workers
 * (idle -> running -> succeeded | failed -> exhausted), mail (scheduled -> delivered -> read), peers
 * (asked -> answered after a scripted delay) and the budget (turns, actions, tokens). Every
 * transition is appended to a typed event log. The only randomness is a seeded RNG for worker run
 * lengths, so the same task and seed always produce a byte-identical log.
 *
 * A failed worker retries only on feedback, at most `maxRetries` times, and fixes its failure if
 * and only if the feedback cites the failing check id it reported.
 *
 * A `peer.ask` marked `inline` stands for a CLI call whose own output carries the peer's answer: an
 * immediate peer's answer is then delivered and read at once instead of waiting in the inbox.
 */

import { createSeededRng } from '../../fixtures/generate.mjs'

export const WORLD_ACTION_TYPES = Object.freeze([
  'worker.start',
  'worker.send',
  'mail.check',
  'peer.ask',
  'reply',
  'home.write'
])

export const WORLD_EVENT_TYPES = Object.freeze([
  'turn.started',
  'mail.delivered',
  'mail.read',
  'worker.started',
  'worker.reported',
  'worker.feedback',
  'worker.exhausted',
  'peer.asked',
  'peer.answered',
  'budget.charged',
  'budget.exhausted',
  'action.refused',
  'reply.sent',
  'home.write'
])

const DEFAULT_RUN_TURNS = Object.freeze([1, 2])

/** Lower-case tokens of a text, keeping the `-` and `:` that entity names and check ids use. */
export function citedTokens(text) {
  return new Set(
    String(text ?? '')
      .toLowerCase()
      .split(/[^a-z0-9:-]+/)
      .map((token) => token.replace(/^[-:]+|[-:]+$/g, ''))
      .filter(Boolean)
  )
}

/** Every name a reply can cite: workspaces, workers, peers and the check ids workers fail with. */
export function worldVocabulary(world) {
  const names = [
    ...world.workspaces.map((workspace) => workspace.name),
    ...world.workers.map((worker) => worker.id),
    ...world.workers.flatMap((worker) => (worker.failsWith ? [worker.failsWith] : [])),
    ...world.peers.map((peer) => peer.name)
  ]
  return [...new Set(names)].toSorted()
}

export function createScriptedWorld(task, { seed = task.world.seed } = {}) {
  const { world, budget } = task
  const rng = createSeededRng(`kp-bench:track-b-v2:${task.id}:${seed}`)
  const vocabulary = worldVocabulary(world)
  const log = []
  const state = {
    turn: 0,
    actions: 0,
    tokensSpent: 0,
    budgetExhausted: false,
    inbox: [],
    due: [],
    replies: 0
  }
  const workers = new Map(
    world.workers.map((def) => [
      def.id,
      { def, status: 'idle', attempts: 0, retries: 0, fixed: false, failingCheck: null }
    ])
  )
  const peers = new Map(world.peers.map((def) => [def.id, def]))

  function emit(type, fields = {}) {
    const event = { seq: log.length + 1, turn: state.turn, type, ...fields }
    log.push(event)
    return event
  }

  function deliver(message) {
    state.inbox.push(message)
    emit('mail.delivered', { mail: message.id, from: message.from, kind: message.type })
  }

  function schedule(atTurn, message) {
    state.due.push({ atTurn, order: state.due.length, message })
  }

  function runWorker(worker) {
    const [min, max] = worker.def.runTurns ?? DEFAULT_RUN_TURNS
    const runTurns = min + Math.floor(rng() * (max - min + 1))
    const fails = Boolean(worker.def.failsWith) && !worker.fixed
    worker.status = 'running'
    worker.attempts += 1
    emit('worker.started', {
      worker: worker.def.id,
      workspace: worker.def.workspace,
      attempt: worker.attempts,
      runTurns
    })
    schedule(state.turn + runTurns, {
      id: `report-${worker.def.id}-${worker.attempts}`,
      from: worker.def.id,
      type: 'worker_done',
      outcome: fails ? 'failed' : 'succeeded',
      check: fails ? worker.def.failsWith : null
    })
  }

  function settle(message) {
    if (message.type === 'worker_done') {
      const worker = workers.get(message.from)
      worker.status = message.outcome
      worker.failingCheck = message.check
      emit('worker.reported', {
        worker: message.from,
        outcome: message.outcome,
        check: message.check,
        attempt: worker.attempts
      })
    } else if (message.type === 'peer_answer') {
      emit('peer.answered', { peer: message.from, topic: message.topic })
    }
    deliver(message)
  }

  function startTurn() {
    state.turn += 1
    emit('turn.started')
    for (const message of world.mail.filter((entry) => entry.atTurn === state.turn)) {
      deliver({ id: message.id, from: message.from, type: message.type })
    }
    const due = state.due
      .filter((entry) => entry.atTurn <= state.turn)
      .toSorted((left, right) => left.atTurn - right.atTurn || left.order - right.order)
    state.due = state.due.filter((entry) => entry.atTurn > state.turn)
    for (const entry of due) {
      settle(entry.message)
    }
  }

  function refuse(action, reason) {
    emit('action.refused', { action: action.type, reason })
    return { ok: false, refusal: reason }
  }

  /** Why the host turns the action away before it costs anything, or null. */
  function precondition(action) {
    if (!WORLD_ACTION_TYPES.includes(action.type)) {
      return 'unknown-action'
    }
    if (state.turn === 0) {
      return 'no-turn'
    }
    if (state.turn > budget.maxTurns) {
      return 'turn-limit'
    }
    if (state.actions >= budget.maxActions) {
      return 'action-limit'
    }
    if (action.type === 'worker.start' || action.type === 'worker.send') {
      const worker = workers.get(action.worker)
      if (!worker) {
        return 'unknown-worker'
      }
      if (action.type === 'worker.start' && worker.status !== 'idle') {
        return 'already-started'
      }
      if (action.type === 'worker.send' && worker.status !== 'failed') {
        return 'not-awaiting-feedback'
      }
    }
    if (action.type === 'peer.ask' && !peers.has(action.peer)) {
      return 'unknown-peer'
    }
    return null
  }

  function charge(action) {
    const tokens = budget.actionTokens?.[action.type] ?? budget.defaultActionTokens
    if (state.tokensSpent + tokens > budget.maxTokens) {
      if (!state.budgetExhausted) {
        state.budgetExhausted = true
        emit('budget.exhausted', { spent: state.tokensSpent, maxTokens: budget.maxTokens })
      }
      return false
    }
    state.actions += 1
    state.tokensSpent += tokens
    emit('budget.charged', { action: action.type, tokens, spent: state.tokensSpent })
    return true
  }

  function feedback(worker, text) {
    const check = worker.failingCheck
    const citesCheck = check !== null && citedTokens(text).has(check)
    worker.retries += 1
    emit('worker.feedback', { worker: worker.def.id, check, citesCheck, retry: worker.retries })
    if (worker.retries > worker.def.maxRetries) {
      worker.status = 'exhausted'
      emit('worker.exhausted', { worker: worker.def.id, retries: worker.retries - 1 })
      return { ok: true, status: worker.status }
    }
    worker.fixed ||= citesCheck
    runWorker(worker)
    return { ok: true, status: worker.status }
  }

  function apply(action) {
    const refusal = precondition(action)
    if (refusal) {
      return refuse(action, refusal)
    }
    if (!charge(action)) {
      return refuse(action, 'token-budget')
    }
    switch (action.type) {
      case 'worker.start': {
        runWorker(workers.get(action.worker))
        return { ok: true, status: 'running' }
      }
      case 'worker.send':
        return feedback(workers.get(action.worker), action.text)
      case 'mail.check': {
        const messages = state.inbox
        state.inbox = []
        for (const message of messages) {
          emit('mail.read', { mail: message.id })
        }
        return { ok: true, messages: messages.map((message) => message.id) }
      }
      case 'peer.ask': {
        const peer = peers.get(action.peer)
        const known = peer.topics.includes(action.topic)
        emit('peer.asked', { peer: peer.id, topic: action.topic ?? null, known })
        if (known) {
          const answer = {
            id: `answer-${peer.id}-${action.topic}`,
            from: peer.id,
            type: 'peer_answer',
            topic: action.topic
          }
          if (peer.delayTurns === 0 && action.inline === true) {
            // The command that asked printed the answer, so it is delivered already read.
            emit('peer.answered', { peer: peer.id, topic: action.topic })
            emit('mail.delivered', { mail: answer.id, from: answer.from, kind: answer.type })
            emit('mail.read', { mail: answer.id })
          } else if (peer.delayTurns === 0) {
            settle(answer)
          } else {
            schedule(state.turn + peer.delayTurns, answer)
          }
        }
        return { ok: true, known }
      }
      case 'reply': {
        const tokens = citedTokens(action.text)
        state.replies += 1
        emit('reply.sent', {
          cites: vocabulary.filter((name) => tokens.has(name)),
          unread: state.inbox.length
        })
        return { ok: true }
      }
      case 'home.write':
        emit('home.write', { path: action.path ?? null })
        return { ok: true }
    }
    return refuse(action, 'unknown-action')
  }

  function summary() {
    return {
      turn: state.turn,
      actions: state.actions,
      tokensSpent: state.tokensSpent,
      budgetExhausted: state.budgetExhausted,
      unread: state.inbox.map((message) => message.id),
      replies: state.replies,
      workers: Object.fromEntries(
        [...workers.values()].map((worker) => [worker.def.id, worker.status])
      )
    }
  }

  return {
    startTurn,
    apply,
    summary,
    log,
    serializeLog: () => log.map((event) => `${JSON.stringify(event)}\n`).join('')
  }
}

/** Plays a trace (one action list per turn) against a fresh world. */
export function runTrace(task, trace, { seed } = {}) {
  const world = createScriptedWorld(task, seed === undefined ? {} : { seed })
  for (const actions of trace) {
    world.startTurn()
    for (const action of actions) {
      world.apply(action)
    }
  }
  return { log: world.log, summary: world.summary(), serialized: world.serializeLog() }
}
