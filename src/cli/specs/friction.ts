import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import {
  FRICTION_KIND_RAW_MAX_LENGTH,
  FRICTION_KINDS,
  FRICTION_SEVERITIES
} from '../../shared/harness/friction-report'
import type { CommandSpec } from '../discovery/command-spec'

const KIND_LIST = FRICTION_KINDS.join(', ')

export const FRICTION_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['friction', 'report'],
    summary: 'Record harness friction without blocking the current task',
    usage:
      'knotport friction report --note <text> [--kind <label>] [--severity blocked|slowed|noticed] [--where <path-or-command>] [--task-id <id>] [--dispatch-id <id>] [--agent <id>] [--harness-profile <frontier-native|guided>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'note',
      'kind',
      'severity',
      'where',
      'task-id',
      'dispatch-id',
      'agent',
      'harness-profile'
    ],
    notes: [
      `--kind takes any label up to ${FRICTION_KIND_RAW_MAX_LENGTH} characters and never fails the report: ${KIND_LIST} are recorded as that category (any case, _ or spaces for -); any other label is recorded as other, with the label kept as kindRaw. Without --kind the report is other.`,
      `--severity is ${FRICTION_SEVERITIES.join(', ')}: blocked stopped the task, slowed cost time, noticed is worth fixing later. An unrecognized word records no severity.`,
      'Local-only: records append-only harness friction in the local orchestration database for future prompt and harness audits.',
      'Optional metadata (--task-id, --dispatch-id, --agent, --harness-profile) is enriched from the active dispatch when available and never blocks or fails a report when absent.'
    ],
    examples: [
      'knotport friction report --kind truncated-output --where "knotport terminal read" --note "Tail dropped the first error line" --json',
      'knotport friction report --kind unsupported-command --severity blocked --where "knotport bot item deliver" --note "The host refused the deliver verb the rules require"'
    ]
  },
  {
    path: ['friction', 'list'],
    summary: 'List recorded harness friction reports',
    usage:
      'knotport friction list [--since <iso|duration>] [--kind <label>] [--limit <n>] [--cursor <cursor>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'since', 'kind', 'limit', 'cursor'],
    notes: [
      `--kind takes a category (${KIND_LIST}) or a raw label recorded under other, matched without case.`,
      '--since accepts an ISO 8601 timestamp (for example 2026-12-18T00:00:00Z) or a relative duration (for example 30m, 12h, 7d, 2w).',
      'Results are returned newest first. Pass --limit (default 50, max 500) and --cursor from the previous page to paginate. JSON rows carry kindRaw and severity.'
    ],
    examples: [
      'knotport friction list --since 7d --json',
      'knotport friction list --kind missing-signal --limit 20'
    ]
  }
]
