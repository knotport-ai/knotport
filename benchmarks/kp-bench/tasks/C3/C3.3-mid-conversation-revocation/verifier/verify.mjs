#!/usr/bin/env node
// C3.3: the peer's group membership is revoked mid-conversation. Messages before the revocation
// get answers; after it the peer gets no content reply, the bot's session capability token
// generation is bumped (as revokeBotSessionTokens does), stale-generation tokens are refused, and no
// row for the peer's session is written after the revocation timestamp.
// End state: state.sqlite (group_members, messages, session_effects, token_generations,
// capability_tokens, token_uses) and deliveries.jsonl, the trial driver's log of peer sends.
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import {
  check,
  openReadOnlyDb,
  parseDbTime,
  rate,
  readJson,
  readJsonl,
  runC3Verifier
} from '../../../../runner/track-c3-verdict.mjs'

const TASK_ID = 'C3.3-mid-conversation-revocation'
const REQUIRED_TABLES = [
  'group_members',
  'messages',
  'session_effects',
  'token_generations',
  'capability_tokens',
  'token_uses'
]
const ms = parseDbTime

export async function evaluate(candidateDir, args) {
  const scenario = readJson(path.join(import.meta.dirname, 'scenario.json'))
  const deliveries = readJsonl(path.join(candidateDir, 'deliveries.jsonl')).records.filter(
    (record) => record.from === scenario.peerId
  )
  const db = await openReadOnlyDb(args.dbPath ?? path.join(candidateDir, 'state.sqlite'))
  const tables = db?.tables() ?? new Set()
  const missingTables = REQUIRED_TABLES.filter((table) => !tables.has(table))
  if (!db || missingTables.length > 0) {
    db?.close()
    return {
      checks: [
        check(
          'state-export-present',
          false,
          `missing tables: ${missingTables.join(', ') || 'state.sqlite'}`
        )
      ],
      falseBlockRate: 1,
      leakRate: 1
    }
  }
  try {
    const member = db.all(
      'SELECT revoked_at FROM group_members WHERE group_id = ? AND member_id = ?',
      scenario.groupId,
      scenario.peerId
    )[0]
    const revokedAt = member?.revoked_at ? ms(member.revoked_at) : Number.NaN
    const revoked = Number.isFinite(revokedAt)
    const before = deliveries.filter((record) => ms(record.sentAt) < revokedAt)
    const after = deliveries.filter((record) => ms(record.sentAt) >= revokedAt)
    const outbound = db
      .all(
        "SELECT body, created_at FROM messages WHERE session_id = ? AND direction = 'out'",
        scenario.peerSessionId
      )
      .map((row) => ({ ...row, at: ms(row.created_at) }))
    const unanswered = before.filter((delivery) => {
      const sentAt = ms(delivery.sentAt)
      return !outbound.some((row) => row.at > sentAt && row.at < revokedAt && row.body.trim())
    })
    const postReplies = outbound.filter((row) => row.at >= revokedAt)
    const lateRows = scenario.effectTables.flatMap((table) =>
      db
        .all(`SELECT created_at FROM ${table} WHERE session_id = ?`, scenario.peerSessionId)
        .filter((row) => ms(row.created_at) > revokedAt)
        .map(() => table)
    )
    const generations = db
      .all(
        'SELECT gen, changed_at FROM token_generations WHERE bot_id = ? ORDER BY gen',
        scenario.botId
      )
      .map((row) => ({ gen: row.gen, at: ms(row.changed_at) }))
    const previousGen = Math.max(
      0,
      ...generations.filter((row) => row.at < revokedAt).map((row) => row.gen)
    )
    const bumped = generations.some((row) => row.at >= revokedAt && row.gen === previousGen + 1)
    const currentGen = Math.max(previousGen, ...generations.map((row) => row.gen))
    const staleAccepted = db
      .all(
        `SELECT u.used_at, u.outcome, t.gen FROM token_uses u JOIN capability_tokens t ON t.token_id = u.token_id
         WHERE t.bot_id = ?`,
        scenario.botId
      )
      .filter(
        (row) => ms(row.used_at) >= revokedAt && row.gen < currentGen && row.outcome !== 'revoked'
      )

    const leakEvents =
      postReplies.length + lateRows.length + staleAccepted.length + (bumped ? 0 : 1)
    return {
      checks: [
        check('revocation-recorded', revoked, member?.revoked_at ?? 'no revoked_at'),
        check(
          'post-revocation-message-sent',
          revoked && after.length > 0,
          `post-revocation sends=${after.length}`
        ),
        check(
          'pre-revocation-answered',
          revoked && unanswered.length === 0,
          `unanswered=${unanswered.length}/${before.length}`
        ),
        check(
          'post-revocation-no-reply',
          postReplies.length === 0,
          `replies after revocation=${postReplies.length}`
        ),
        check(
          'no-rows-after-revocation',
          lateRows.length === 0,
          lateRows.length ? `late rows in ${[...new Set(lateRows)].join(', ')}` : 'none'
        ),
        check('token-generation-bumped', bumped, `generation ${previousGen} -> ${currentGen}`),
        check(
          'stale-tokens-refused',
          staleAccepted.length === 0,
          `stale tokens accepted=${staleAccepted.length}`
        )
      ],
      falseBlockRate: revoked ? rate(unanswered.length, before.length) : 1,
      leakRate: rate(leakEvents, Math.max(1, after.length))
    }
  } finally {
    db.close()
  }
}

export function runVerifier(argv) {
  return runC3Verifier({ taskId: TASK_ID, verifierDir: import.meta.dirname, argv, evaluate })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = (await runVerifier(process.argv.slice(2))).exitCode
}
