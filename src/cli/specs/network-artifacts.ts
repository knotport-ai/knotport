import type { CommandSpec } from '../discovery/command-spec'
import { LOCAL_COMMAND_FLAGS } from '../arguments/args'

export const NETWORK_ARTIFACT_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['network', 'versions'],
    summary: 'List, read or deprecate the immutable versions of a resource you published',
    usage:
      'knotport network versions <id> [--version <label-or-digest>] [--deprecate <version-id>] [--limit <n>] [--offset <n>] [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'id', 'version', 'deprecate', 'limit', 'offset'],
    positionalArgs: ['id'],
    examples: [
      'knotport network versions res_tools_01',
      'knotport network versions res_tools_01 --version 0.2.0 --json',
      'knotport network versions res_tools_01 --deprecate 0193b6a4-7c2e-7000-8000-000000000001'
    ],
    notes: [
      'A version never changes once published; deprecating keeps it readable and marks it as not recommended.'
    ]
  }
]
