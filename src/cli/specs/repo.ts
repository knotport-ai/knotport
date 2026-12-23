import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

export const REPO_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['repo', 'list'],
    summary: 'List repos registered in Knotport',
    usage: 'knotport repo list [--json]',
    allowedFlags: [...GLOBAL_FLAGS]
  },
  {
    path: ['repo', 'add'],
    summary: 'Add a project to Knotport by filesystem path',
    usage: 'knotport repo add --path <path> [--kind git|folder] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'path', 'kind'],
    notes: [
      'Defaults to git. Use --kind folder for an ordinary directory, including a parent of separate Git repositories; worktrees attached to a folder workspace appear in its Source Control panel, one section each.',
      'With --environment, --path must be an absolute path on that Knotport server.'
    ],
    examples: ['knotport repo add --path /abs/path/to/folder --kind folder --json']
  },
  {
    path: ['repo', 'show'],
    summary: 'Show one registered repo',
    usage: 'knotport repo show --repo <selector> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'repo']
  },
  {
    path: ['repo', 'status'],
    summary: "Show each local checkout's branch, uncommitted files and stashes",
    usage: 'knotport repo status [--repo <selector>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'repo'],
    notes: [
      'Read-only. Covers Git projects on this computer; ahead and behind are as of the last fetch.'
    ],
    examples: ['knotport repo status', 'knotport repo status --repo name:acme-web --json']
  },
  {
    path: ['repo', 'memory'],
    summary: "Show Claude Code's saved notes about a project",
    usage: 'knotport repo memory <project> [--json]',
    positionalArgs: ['project'],
    allowedFlags: [...GLOBAL_FLAGS, 'project'],
    notes: [
      "Read-only: prints the project's MEMORY.md index and names its other notes. <project> is a name, id or path from `knotport repo list`."
    ],
    examples: ['knotport repo memory acme-web']
  },
  {
    path: ['repo', 'set'],
    summary: "Set a project's display name, worktree visibility, or browser profile",
    usage:
      'knotport repo set --repo <selector> [--display-name <text>] [--external-worktree-visibility show|hide|inherit] [--browser-profile <id>|inherit] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'repo',
      'display-name',
      'external-worktree-visibility',
      'browser-profile'
    ],
    notes: [
      '--display-name changes the project label without moving the repository or its worktrees. Use name:<new name> for later commands.',
      'show and hide override the global non-Knotport worktree visibility default for this repo; inherit clears the override.',
      'Per-worktree visibility rules still apply.',
      "--browser-profile picks the profile new browser tabs in this repo use, overriding the Browser setting's profile for new tabs; inherit clears it. Ids come from `knotport tab profile list`; `default` is the Default profile."
    ],
    examples: [
      'knotport repo set --repo path:/path/to/repo --display-name "Acme Web"',
      'knotport repo set --repo path:/path/to/repo --external-worktree-visibility show --json',
      'knotport repo set --repo name:acme-web --browser-profile <profileId> --json'
    ]
  },
  {
    path: ['repo', 'hide'],
    summary: "Hide a project from Knotport's sidebar",
    usage: 'knotport repo hide --repo <selector> [--host <host>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'repo', 'host'],
    notes: [
      'Only the view changes: open terminals, agents, automations and scripts keep running, and repo list still lists the repo with hiddenAt set.',
      "Hiding applies to one host's copy; with --host, it picks which copy of a repo set up on several hosts.",
      'On a paired Knotport server the flag lives on that server, so it hides the project for everyone connected to it.'
    ],
    examples: ['knotport repo hide --repo name:knotport --json']
  },
  {
    path: ['repo', 'unhide'],
    summary: "Show a hidden project in Knotport's sidebar again",
    usage: 'knotport repo unhide --repo <selector> [--host <host>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'repo', 'host'],
    notes: [
      "Shows one host's copy again; on a paired Knotport server, for everyone connected to it."
    ]
  },
  {
    path: ['repo', 'set-base-ref'],
    summary: "Set the repo's default base ref for future worktrees",
    usage: 'knotport repo set-base-ref --repo <selector> --ref <ref> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'repo', 'ref']
  },
  {
    path: ['repo', 'search-refs'],
    summary: 'Search branch/tag refs within a repo',
    usage: 'knotport repo search-refs --repo <selector> --query <text> [--limit <n>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'repo', 'query', 'limit']
  }
]
