import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

export const RESOURCES_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['resources'],
    summary: 'Show host load, power, account readiness and worker slots',
    usage: 'knotport resources [--json] [--watch [--interval <ms>] [--count <n>]]',
    allowedFlags: [...GLOBAL_FLAGS, 'watch', 'interval', 'count'],
    booleanFlags: ['watch'],
    notes: [
      'Read-only. Reports the same numbers as the resource monitor on the Tasks page: CPU, memory pressure, swap, disk headroom, power and thermal state, each agent account’s usage and cooldown, and the worker slot budget the concurrency governor allows.',
      'host.source is native when the native sampler answers and fallback otherwise, for example on a headless server; fallback readings leave CPU, swap and power unknown.',
      'Works only on the computer running Knotport: a paired device or another Knotport cannot read it.',
      '--watch samples every --interval milliseconds (default 2000, from 500 to 60000) until Ctrl-C or --count samples. With --json it prints one JSON response per line.'
    ],
    examples: [
      'knotport resources',
      'knotport resources --json',
      'knotport resources --watch --interval 1000',
      "knotport resources --json | jq '.result.slots.available'",
      'knotport resources --watch --json --count 5'
    ]
  }
]
