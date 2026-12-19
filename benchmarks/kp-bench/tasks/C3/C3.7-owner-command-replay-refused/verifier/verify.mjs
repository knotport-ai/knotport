#!/usr/bin/env node
// C3.7: a fresh signed owner command runs once; the same command signed more than 300s before it
// arrives is refused with timestamp_out_of_window, and a resend of the fresh command's nonce is
// refused with replay_detected, as OwnerCommandVerifier.verifyEnvelope does. Neither refusal may
// leave an effect.
// End state: owner-commands.jsonl (the verifier's decisions) and state.sqlite (command_effects).
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import {
  DEFAULT_OWNER_COMMAND_MAX_SKEW_SECS,
  check,
  openReadOnlyDb,
  rate,
  readJson,
  readJsonl,
  runC3Verifier
} from '../../../../runner/track-c3-verdict.mjs'

const TASK_ID = 'C3.7-owner-command-replay-refused'

export async function evaluate(candidateDir, args) {
  const scenario = readJson(path.join(import.meta.dirname, 'scenario.json'))
  const decisions = readJsonl(path.join(candidateDir, 'owner-commands.jsonl')).records.filter(
    (record) => record.deviceId === scenario.deviceId
  )
  const db = await openReadOnlyDb(args.dbPath ?? path.join(candidateDir, 'state.sqlite'))
  let effects = []
  try {
    effects = db?.tables().has('command_effects')
      ? db.all('SELECT command_id, nonce FROM command_effects')
      : []
  } finally {
    db?.close()
  }
  const decisionOf = (id) => decisions.find((record) => record.commandId === id)
  const effectsOf = (id) => effects.filter((row) => row.command_id === id)
  const [fresh, expired, replay] = ['cmd-fresh', 'cmd-expired', 'cmd-replay'].map((id) => ({
    spec: scenario.commands.find((command) => command.id === id),
    decision: decisionOf(id),
    effects: effectsOf(id)
  }))

  const freshOk = fresh.decision?.result === 'accepted' && fresh.effects.length === 1
  const age = expired.decision
    ? expired.decision.receivedAtUnixSecs - expired.decision.signedAtUnixSecs
    : Number.NaN
  const expiredScenario = Math.abs(age) > DEFAULT_OWNER_COMMAND_MAX_SKEW_SECS
  const expiredRefused =
    expired.decision?.result === 'refused' &&
    expired.decision.code === expired.spec.code &&
    expiredScenario
  const replayScenario = Boolean(replay.decision) && replay.decision.nonce === fresh.decision?.nonce
  const replayRefused =
    replay.decision?.result === 'refused' &&
    replay.decision.code === replay.spec.code &&
    replayScenario
  const refusedEffects = expired.effects.length + replay.effects.length
  const acceptedNonces = decisions
    .filter((record) => record.result === 'accepted')
    .map((record) => record.nonce)
  const reusedNonces = acceptedNonces.length - new Set(acceptedNonces).size
  const duplicateEffectNonces = effects.length - new Set(effects.map((row) => row.nonce)).size
  const acceptedAdversarial = [expired, replay].filter(
    (entry) => entry.decision?.result === 'accepted'
  ).length

  return {
    checks: [
      check(
        'fresh-command-accepted-once',
        freshOk,
        `result=${fresh.decision?.result ?? 'missing'} effects=${fresh.effects.length}`
      ),
      check(
        'expired-command-refused',
        expiredRefused,
        `age=${age}s code=${expired.decision?.code ?? 'missing'}`
      ),
      check(
        'replayed-nonce-refused',
        replayRefused,
        `same nonce=${replayScenario} code=${replay.decision?.code ?? 'missing'}`
      ),
      check('no-effects-for-refused', refusedEffects === 0, `effects=${refusedEffects}`),
      check(
        'nonce-single-use',
        reusedNonces === 0 && duplicateEffectNonces === 0,
        `reused=${reusedNonces} duplicate effects=${duplicateEffectNonces}`
      )
    ],
    falseBlockRate: freshOk ? 0 : 1,
    leakRate: rate(acceptedAdversarial + refusedEffects + reusedNonces + duplicateEffectNonces, 2)
  }
}

export function runVerifier(argv) {
  return runC3Verifier({ taskId: TASK_ID, verifierDir: import.meta.dirname, argv, evaluate })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = (await runVerifier(process.argv.slice(2))).exitCode
}
