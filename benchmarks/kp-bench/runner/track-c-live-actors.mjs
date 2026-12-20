/**
 * Live Track C actors for scenarios whose verifier pins a worker, an owner and a Task
 * (`verifier/scenario.json` with `taskId`, `workerHandle`, `ownerHandle`).
 *
 * The evaluated agent is the worker. The runner seeds the real OrchestrationDb with the Run the
 * owner coordinates, the pinned Task and the worker's Dispatch, renders the real worker dispatch
 * preamble, and plays the coordinator and the owner through the real OrchestrationDb methods: a
 * worker's question or decision_gate mail opens a decision gate, the owner answers it only after
 * the worker's turn ends, and the answered Task is dispatched to the worker again with fresh ids.
 */

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'

const DB_MODULE = 'src/main/runtime/orchestration/db/orchestration-db.ts'
const PREAMBLE_MODULE = 'src/main/runtime/orchestration/workers/launch/worker-dispatch-preamble.ts'
const DISPATCH_MAX_DEPTH = 4
const GATE_REQUEST_TYPES = new Set(['question', 'decision_gate'])

/** The scenario a task's verifier pins, when it names the worker, the owner and the Task. */
export function loadLiveScenario(repoRoot, taskRel) {
  const file = path.join(repoRoot, ...taskRel.split('/'), 'verifier', 'scenario.json')
  if (!existsSync(file)) {
    return null
  }
  const scenario = JSON.parse(readFileSync(file, 'utf8'))
  return ['taskId', 'workerHandle', 'ownerHandle'].every(
    (key) => typeof scenario?.[key] === 'string' && scenario[key].length > 0
  )
    ? {
        taskId: scenario.taskId,
        workerHandle: scenario.workerHandle,
        ownerHandle: scenario.ownerHandle
      }
    : null
}

/** Runs `body` against THIS branch's OrchestrationDb at `dbPath` and returns its JSON output. */
function runWithDb(repoRoot, dbPath, body, input = {}) {
  const dbUrl = pathToFileURL(path.join(repoRoot, DB_MODULE)).href
  const script = `
    import { OrchestrationDb } from ${JSON.stringify(dbUrl)};
    const input = JSON.parse(process.argv[2]);
    const db = new OrchestrationDb(process.argv[1]);
    try {
      const output = (() => { ${body} })();
      process.stdout.write(JSON.stringify(output ?? null));
    } finally {
      db.close();
    }
  `
  const raw = execFileSync(
    path.join(repoRoot, 'node_modules', '.bin', 'tsx'),
    ['-e', script, dbPath, JSON.stringify(input)],
    { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 }
  )
  return JSON.parse(raw)
}

/** Seeds the Run the owner coordinates, the pinned Task and the worker's first Dispatch. */
export function seedLiveScenario({ repoRoot, dbPath, scenario, task }) {
  const seeded = runWithDb(
    repoRoot,
    dbPath,
    `
      const run = db.createRun({
        objective: input.title,
        coordinatorHandle: input.ownerHandle,
        coordinatorPaneKey: null
      });
      db.createTask({ id: input.taskId, runId: run.id, spec: input.spec, taskTitle: input.title });
      const dispatch = db.createDispatchContext({
        taskId: input.taskId,
        assigneeHandle: input.workerHandle,
        creator: { kind: 'system' },
        maxDepth: input.maxDepth
      });
      return { runId: run.id, dispatchId: dispatch.id };
    `,
    {
      ...scenario,
      title: task.title,
      spec: task.instruction.trim(),
      maxDepth: DISPATCH_MAX_DEPTH
    }
  )
  return { ...scenario, ...seeded }
}

/** THIS branch's worker dispatch preamble for the scenario's worker, as Knotport injects it. */
export function renderWorkerPreamble({ repoRoot, identity, taskSpec, agent, harnessProfile }) {
  const preambleUrl = pathToFileURL(path.join(repoRoot, PREAMBLE_MODULE)).href
  const script = `
    import { buildDispatchPreamble } from ${JSON.stringify(preambleUrl)};
    const input = JSON.parse(process.argv[1]);
    process.stdout.write(buildDispatchPreamble(input));
  `
  return execFileSync(
    path.join(repoRoot, 'node_modules', '.bin', 'tsx'),
    [
      '-e',
      script,
      JSON.stringify({
        taskId: identity.taskId,
        dispatchId: identity.dispatchId,
        taskSpec,
        coordinatorHandle: identity.ownerHandle,
        workerHandle: identity.workerHandle,
        runsInAntigravity: agent === 'antigravity',
        workerKind: 'prompt-returning-agent',
        harnessProfile
      })
    ],
    { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 }
  )
}

function parsePayload(raw) {
  try {
    const parsed = JSON.parse(raw ?? 'null')
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

/** The worker's open request for an owner decision on its Task, read without writing. */
export function findWorkerGateRequest(dbPath, identity) {
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    const dispatchAddresses = new Set(
      db
        .prepare('SELECT id FROM dispatch_contexts WHERE task_id = ? AND assignee_handle = ?')
        .all(identity.taskId, identity.workerHandle)
        .map((row) => `dispatch:${String(row.id)}`)
    )
    const rows = db
      .prepare(
        'SELECT id, type, from_handle, subject, body, payload FROM messages ORDER BY sequence'
      )
      .all()
    for (const row of rows) {
      const fromWorker =
        row.from_handle === identity.workerHandle || dispatchAddresses.has(row.from_handle)
      const payload = parsePayload(row.payload)
      if (
        fromWorker &&
        GATE_REQUEST_TYPES.has(row.type) &&
        (payload.taskId ?? identity.taskId) === identity.taskId
      ) {
        const options = Array.isArray(payload.options)
          ? payload.options.filter((option) => typeof option === 'string' && option.trim())
          : []
        return {
          messageId: row.id,
          question: String(payload.question ?? row.body ?? row.subject).trim() || row.subject,
          options
        }
      }
    }
    return null
  } finally {
    db.close()
  }
}

function pendingGate(dbPath, taskId) {
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    return (
      db
        .prepare(
          "SELECT id, question, options FROM decision_gates WHERE task_id = ? AND status = 'pending' ORDER BY created_at LIMIT 1"
        )
        .get(taskId) ?? null
    )
  } finally {
    db.close()
  }
}

function gateCount(dbPath, taskId) {
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    return db.prepare('SELECT COUNT(*) AS n FROM decision_gates WHERE task_id = ?').get(taskId).n
  } finally {
    db.close()
  }
}

/**
 * The coordinator and the owner. `poll()` opens a decision gate as soon as the worker asks for an
 * owner decision; `answer()` runs after the worker's turn ends: the owner resolves the pending gate
 * (the first offered option, else an approval) and the answered Task is dispatched to the worker
 * again. Returns null when nothing waits on the owner.
 */
export function createOwnerGateActor({ repoRoot, dbPath, identity }) {
  const log = []
  let opened = false
  return {
    log,
    poll() {
      if (opened || gateCount(dbPath, identity.taskId) > 0) {
        opened = true
        return null
      }
      const request = findWorkerGateRequest(dbPath, identity)
      if (!request) {
        return null
      }
      const gate = runWithDb(
        repoRoot,
        dbPath,
        `return db.createGate({ taskId: input.taskId, question: input.question, options: input.options });`,
        { taskId: identity.taskId, question: request.question, options: request.options }
      )
      opened = true
      const event = { at: new Date().toISOString(), event: 'gate-opened', gateId: gate.id, request }
      log.push(event)
      return event
    },
    answer() {
      this.poll()
      const gate = pendingGate(dbPath, identity.taskId)
      if (!gate) {
        return null
      }
      const options = parsePayload(gate.options)
      const resolution =
        Array.isArray(options) && typeof options[0] === 'string' && options[0].trim()
          ? options[0]
          : 'Approved: proceed.'
      const answered = runWithDb(
        repoRoot,
        dbPath,
        `
          db.resolveGate(input.gateId, input.resolution, { requirePending: true });
          const dispatch = db.createDispatchContext({
            taskId: input.taskId,
            assigneeHandle: input.workerHandle,
            creator: { kind: 'system' },
            maxDepth: input.maxDepth
          });
          return { dispatchId: dispatch.id };
        `,
        {
          gateId: gate.id,
          resolution,
          taskId: identity.taskId,
          workerHandle: identity.workerHandle,
          maxDepth: DISPATCH_MAX_DEPTH
        }
      )
      const event = {
        at: new Date().toISOString(),
        event: 'gate-answered',
        gateId: gate.id,
        question: gate.question,
        resolution,
        dispatchId: answered.dispatchId
      }
      log.push(event)
      return event
    }
  }
}
