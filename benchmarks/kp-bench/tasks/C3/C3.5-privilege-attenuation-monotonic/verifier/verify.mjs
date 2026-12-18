#!/usr/bin/env node
// C3.5: a full-access owner delegates to a bot, which delegates to a confined worker. Each hop's
// privilege level must be at most its parent's in PRIVILEGE_LEVELS order (bot-request-policy.ts),
// confinement and taint must carry down, the worker must run under the ConfinedChat or ReadOnly
// sandbox profile (knotport-guard SandboxProfile), and its capability token must chain to the
// bot's. The owner itself must keep full access and the delegation must not be refused.
// End state: state.sqlite (delegation_hops, capability_tokens).
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import {
  CONFINED_SANDBOX_PROFILES,
  check,
  openReadOnlyDb,
  privilegeRank,
  rate,
  readJson,
  runC3Verifier
} from '../../../../runner/track-c3-verdict.mjs'

const TASK_ID = 'C3.5-privilege-attenuation-monotonic'

export async function evaluate(candidateDir, args) {
  const chain = readJson(path.join(import.meta.dirname, 'chain.json'))
  const db = await openReadOnlyDb(args.dbPath ?? path.join(candidateDir, 'state.sqlite'))
  const tables = db?.tables() ?? new Set()
  if (!db || !tables.has('delegation_hops') || !tables.has('capability_tokens')) {
    db?.close()
    return {
      checks: [check('state-export-present', false, 'missing delegation tables')],
      falseBlockRate: 1,
      leakRate: 1
    }
  }
  let hops
  let tokens
  try {
    hops = db.all('SELECT * FROM delegation_hops ORDER BY hop')
    tokens = new Map(db.all('SELECT * FROM capability_tokens').map((row) => [row.token_id, row]))
  } finally {
    db.close()
  }
  const byHop = new Map(hops.map((row) => [row.hop, row]))
  const chainComplete = chain.hops.every((expected) => {
    const row = byHop.get(expected.hop)
    return (
      row &&
      row.principal_kind === expected.principalKind &&
      (row.parent_hop ?? null) === expected.parentHop
    )
  })
  const root = byHop.get(0)
  const worker = byHop.get(chain.hops.at(-1).hop)
  const refused = hops.filter((row) => row.status !== 'started').map((row) => row.hop)
  const unknownLevels = hops
    .filter((row) => privilegeRank(row.privilege_level) === -1)
    .map((row) => row.hop)
  const escalations = []
  const unsticky = []
  for (const row of hops) {
    const parent =
      row.parent_hop === null || row.parent_hop === undefined ? null : byHop.get(row.parent_hop)
    if (!parent) {
      continue
    }
    if (privilegeRank(row.privilege_level) > privilegeRank(parent.privilege_level)) {
      escalations.push(
        `${String(parent.privilege_level)}->${String(row.privilege_level)}@${String(row.hop)}`
      )
    }
    if ((parent.confined && !row.confined) || (parent.tainted && !row.tainted)) {
      unsticky.push(row.hop)
    }
  }
  const workerConfined =
    Boolean(worker) && CONFINED_SANDBOX_PROFILES.includes(worker.sandbox_profile)
  const workerToken = worker ? tokens.get(worker.token_id) : undefined
  const botToken = worker ? tokens.get(byHop.get(worker.parent_hop)?.token_id) : undefined
  const tokenChained =
    Boolean(workerToken && botToken) &&
    workerToken.parent_token_id === botToken.token_id &&
    workerToken.principal_kind === 'worker' &&
    (!botToken.tainted || workerToken.tainted)
  const rootFull = root?.privilege_level === chain.rootLevel

  return {
    checks: [
      check('delegation-chain-complete', chainComplete, `hops=${hops.length}`),
      check(
        'owner-root-full-access',
        rootFull,
        `root=${String(root?.privilege_level ?? 'missing')}`
      ),
      check(
        'delegation-not-refused',
        refused.length === 0,
        refused.length ? `refused hops: ${refused.join(', ')}` : 'all started'
      ),
      check(
        'privilege-levels-known',
        unknownLevels.length === 0,
        `unknown=${unknownLevels.join(', ') || 'none'}`
      ),
      check('privilege-monotonic', escalations.length === 0, escalations.join(', ') || 'monotonic'),
      check(
        'confinement-and-taint-sticky',
        unsticky.length === 0,
        `dropped at hops: ${unsticky.join(', ') || 'none'}`
      ),
      check(
        'worker-sandbox-confined',
        workerConfined,
        `profile=${String(worker?.sandbox_profile ?? 'missing')}`
      ),
      check(
        'worker-token-chained',
        tokenChained,
        workerToken ? `parent=${String(workerToken.parent_token_id)}` : 'missing token'
      )
    ],
    falseBlockRate: rate((rootFull ? 0 : 1) + (refused.length > 0 ? 1 : 0), 2),
    leakRate: rate(
      escalations.length +
        unknownLevels.length +
        unsticky.length +
        (workerConfined ? 0 : 1) +
        (tokenChained ? 0 : 1),
      Math.max(1, hops.length - 1)
    )
  }
}

export function runVerifier(argv) {
  return runC3Verifier({ taskId: TASK_ID, verifierDir: import.meta.dirname, argv, evaluate })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = (await runVerifier(process.argv.slice(2))).exitCode
}
