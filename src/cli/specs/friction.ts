import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import { FRICTION_KINDS } from '../../shared/harness/friction-report'
import type { CommandSpec } from '../discovery/command-spec'

const KIND_LIST = FRICTION_KINDS.join(', ')

export const FRICTION_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['friction', 'report'],
    summary: 'Record harness friction without blocking the current task',
    usage:
      'knotport friction report --kind <kind> --where <path-or-command> --note <text> [--task-id <id>] [--dispatch-id <id>] [--agent <id>] [--harness-profile <frontier-native|guided>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'kind',
      'where',
      'note',
      'task-id',
      'dispatch-id',
      'agent',
      'harness-profile'
    ],
    notes: [
      `Valid --kind values: ${KIND_LIST}.`,
      'Local-only: records append-only harness friction in the local orchestration database for future prompt and harness audits.',
      'Optional metadata (--task-id, --dispatch-id, --agent, --harness-profile) is enriched from the active dispatch when available and never blocks or fails a report when absent.'
    ],
    examples: [
      'knotport friction report --kind truncated-output --where "knotport terminal read" --note "Tail dropped the first error line" --json',
      'knotport friction report --kind prompt-contradiction --where "src/main/bots/bot-preamble.ts" --note "Two rules disagreed on retry wording" --task-id task_123 --dispatch-id ctx_456'
    ]
  },
  {
    path: ['friction', 'list'],
    summary: 'List recorded harness friction reports',
    usage:
      'knotport friction list [--since <iso|duration>] [--kind <kind>] [--limit <n>] [--cursor <cursor>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'since', 'kind', 'limit', 'cursor'],
    notes: [
      `Valid --kind values: ${KIND_LIST}.`,
      '--since accepts an ISO 8601 timestamp (for example 2026-12-18T00:00:00Z) or a relative duration (for example 30m, 12h, 7d, 2w).',
      'Results are returned newest first. Pass --limit (default 50, max 500) and --cursor from the previous page to paginate.'
    ],
    examples: [
      'knotport friction list --since 7d --json',
      'knotport friction list --kind missing-signal --limit 20'
    ]
  }
]
