import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

export const PORTS_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['ports'],
    summary: 'List the listening ports Knotport detected for a workspace',
    usage: 'knotport ports [--worktree <selector>] [--all] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'worktree', 'all'],
    notes: [
      'Defaults to the Knotport workspace that contains the current directory.',
      'Scans the host the workspace runs on and lists the ports Knotport tied to it, by process working directory (match=cwd) or command line (match=command).',
      '--all lists every listener found on that host, including other workspaces and processes Knotport could not tie to one. A native folder workspace needs --all, because Knotport does not tie ports to folders.',
      'url is the address the dev server printed in a Knotport terminal; it is missing when Knotport did not see one.'
    ],
    examples: [
      'knotport ports',
      'knotport ports --worktree branch:feature/login --json',
      'knotport ports --all',
      "knotport ports --json | jq -r '.result.ports[0].advertisedUrl'"
    ]
  }
]
