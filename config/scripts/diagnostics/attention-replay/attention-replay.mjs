// How many alerts one profile's owner got, and how many could have waited for them to wake up.
// Usage: pnpm exec bun config/scripts/diagnostics/attention-replay/attention-replay.mjs
//   --profile <folder> [--user-data <folder>] [--account <id>] [--days 28] [--time-zone <IANA name>] [--json]
// It reads local databases without writing to them, uses no network, and prints totals only: never when
// its owner sleeps or works, in either form.
import { existsSync } from 'node:fs'
import process from 'node:process'
import { parseArgs } from 'node:util'
import { rhythmSourceFiles } from '../../../../src/main/attention/rhythm-source-files'
import { goalStoreFile } from '../../../../src/main/bots/goals/goal-store-file'
import { computerTimeZone } from '../../../../src/shared/attention/zoned-clock'
import { attentionReport } from './attention-report'

const { values } = parseArgs({
  options: {
    profile: { type: 'string' },
    'user-data': { type: 'string' },
    account: { type: 'string' },
    days: { type: 'string', default: '28' },
    'time-zone': { type: 'string' },
    json: { type: 'boolean', default: false }
  }
})
const days = Number(values.days)
if (!values.profile || !existsSync(values.profile) || !Number.isInteger(days) || days < 1) {
  console.error('Give --profile <an existing profile folder>, and --days as a whole number.')
  process.exit(2)
}

const report = attentionReport({
  files: rhythmSourceFiles({
    profile: values.profile,
    userData: values['user-data'] ?? values.profile,
    account: values.account ?? null
  }),
  goals: goalStoreFile(values.profile),
  timeZone: values['time-zone'] ?? computerTimeZone(),
  days,
  now: Date.now()
})

const share = (part, whole) => (whole === 0 ? 'none' : `${Math.round((100 * part) / whole)}%`)

function print({ replay, decisions }) {
  const perDay = (count) => (count / replay.days).toFixed(1)
  console.log(`Last ${replay.days} days`)
  console.log(`Alerts: ${replay.alerts} (${perDay(replay.alerts)} a day)`)
  console.log(`While asleep: ${replay.asleep} (${perDay(replay.asleep)} a day)`)
  console.log(
    `Would have waited: ${replay.held}; would still have come: ${replay.alerts - replay.held}`
  )
  for (const [category, { alerts, held }] of Object.entries(replay.byCategory)) {
    console.log(`  ${category}: ${alerts} alerts, ${held} would have waited`)
  }
  console.log(
    `Questions answered within 10 minutes: ${replay.answeredSoon} of ${replay.answerable} (${share(replay.answeredSoon, replay.answerable)})`
  )
  const median =
    decisions.medianMs === null ? 'none' : `${Math.round(decisions.medianMs / 60_000)} min`
  console.log(
    `Decisions between agents: ${decisions.decisions}, middle wait ${median}; escalations: ${decisions.escalations}`
  )
}

if (values.json) {
  console.log(JSON.stringify(report, null, 2))
} else {
  print(report)
}
