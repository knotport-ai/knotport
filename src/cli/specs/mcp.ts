import { CLI_GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import type { CommandSpec } from '../discovery/command-spec'
import { LOCAL_COMMAND_FLAGS } from '../arguments/args'

export const MCP_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['mcp', 'list'],
    summary: 'List the MCP servers configured in Knotport on the selected host',
    usage: 'knotport mcp list [--json]',
    allowedFlags: [...CLI_GLOBAL_FLAGS],
    notes: [
      'JSON includes server IDs, names, transport, source plugin keys, agent exclusions and counts of explicit workspace assignments.'
    ],
    examples: ['knotport mcp list --json']
  },
  {
    path: ['mcp', 'connect'],
    summary: "Run one of this host's MCP servers over stdio for an agent's own MCP config",
    usage: 'knotport mcp connect <id> --agent <agent> [--workspace <id> | --outside-workspace]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'id', 'agent', 'workspace', 'outside-workspace'],
    booleanFlags: ['outside-workspace'],
    positionalArgs: ['id'],
    // Knotport writes it into Grok's, Cursor's and Droid's MCP files; nobody types it.
    hidden: true
  },
  {
    path: ['mcp', 'exec'],
    summary: "Start one of this host's command MCP servers with its saved environment",
    usage: 'knotport mcp exec <id> --agent <agent> [--workspace <id> | --outside-workspace]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'id', 'agent', 'workspace', 'outside-workspace'],
    booleanFlags: ['outside-workspace'],
    positionalArgs: ['id'],
    // Knotport writes it into an agent terminal's MCP config for a server with saved env; nobody types it.
    hidden: true
  },
  {
    path: ['mcp', 'env'],
    summary: "Print a command MCP server's saved environment for a WSL terminal's wrapper",
    usage: 'knotport mcp env <id> --agent <agent> [--workspace <id> | --outside-workspace]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'id', 'agent', 'workspace', 'outside-workspace'],
    booleanFlags: ['outside-workspace'],
    positionalArgs: ['id'],
    // Knotport's WSL wrapper reads its NUL-separated output from a pipe; nobody types it.
    hidden: true
  },
  {
    path: ['mcp', 'serve'],
    summary: "Serve the accounts connected in Knotport to an agent's own MCP config over stdio",
    usage: 'knotport mcp serve --client <id> [--wait-ms <n>]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'client', 'wait-ms'],
    // `mcp attach` writes it into an agent's MCP config; nobody types it.
    hidden: true
  },
  {
    path: ['mcp', 'attach'],
    summary:
      'Let an agent outside Knotport use the accounts connected here, asking before each write',
    searchKeywords: ['claude code', 'codex', 'cursor', 'gmail', 'github', 'connector', 'hub'],
    usage:
      'knotport mcp attach <agent> [--scope user|project] [--transport stdio|http] [--label <name>] [--manage <group>…] [--rotate] [--dry-run] [--yes] [--json]',
    allowedFlags: [
      ...LOCAL_COMMAND_FLAGS,
      'agent',
      'scope',
      'transport',
      'label',
      'manage',
      'rotate',
      'dry-run',
      'yes'
    ],
    booleanFlags: ['rotate'],
    repeatableFlags: ['manage'],
    positionalArgs: ['agent'],
    notes: [
      "Adds one entry to the agent's own MCP config and changes nothing else in the file. The agent gets no account's token, only one that works on this computer until you detach it.",
      'A service the agent already reaches its own way (its GitHub server, a claude.ai connector) is left to it. --manage <group> serves it through Knotport too.',
      'Apple Calendar, Reminders and Contacts start off. Turn them on with knotport mcp grant in an interactive terminal, or in Settings → Connections. Attaching again with Apple access kept by detach --keep-grants needs an interactive terminal too, even with --yes.',
      'Agents: claude, codex, cursor, opencode, gemini, copilot, pi, grok, droid, amp, antigravity.'
    ],
    flagHelp: {
      scope:
        '--scope <user|project>  Your own config (default), or the file this folder shares (it then holds a client token: keep it out of git)',
      transport: '--transport <kind>      stdio (default) or http',
      label: '--label <name>          The name its approval requests show',
      manage: '--manage <group>        Serve a group the agent already reaches itself; repeatable',
      rotate: '--rotate                Give an attached agent a new token',
      'dry-run': '--dry-run               Print the entry and its file, and change nothing',
      yes: '--yes                   Attach without asking'
    },
    examples: [
      'knotport mcp attach claude --dry-run',
      'knotport mcp attach codex --yes',
      'knotport mcp attach cursor --scope project --label "Cursor, app repo"'
    ]
  },
  {
    path: ['mcp', 'detach'],
    summary: "End an attached agent's access and take its entry out of its MCP config",
    usage: 'knotport mcp detach <client|agent> [--keep-grants] [--force] [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'client', 'keep-grants', 'force'],
    booleanFlags: ['keep-grants'],
    positionalArgs: ['client'],
    destructive: true,
    notes: [
      'Access ends even when the entry stays: an entry you edited is left for you unless --force is given.'
    ],
    flagHelp: {
      'keep-grants': '--keep-grants           Give the same access back at the next attach',
      force: '--force                 Remove the entry although you edited it'
    },
    examples: ['knotport mcp detach claude', 'knotport mcp detach cursor --keep-grants']
  },
  {
    path: ['mcp', 'clients'],
    summary: 'List attached agents with what each may do',
    usage: 'knotport mcp clients [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS],
    notes: ['A group is off, read, ask (you approve each write) or auto.'],
    examples: ['knotport mcp clients --json']
  },
  {
    path: ['mcp', 'grant'],
    summary: 'Set what an attached agent may do with one service',
    usage:
      'knotport mcp grant <client|agent> <group> <off|read|ask|auto> [--repo <owner/name>…] [--account <id>…] [--yes] [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'client', 'group', 'access', 'repo', 'account', 'yes'],
    repeatableFlags: ['repo', 'account'],
    positionalArgs: ['client', 'group', 'access'],
    notes: [
      'auto lets the agent write without asking, and an apple- group opens data on this Mac, so both need your confirmation in an interactive terminal: --yes alone is refused elsewhere. You can also change them in Settings → Connections.',
      'auto on github also needs a --repo allowlist.',
      'Groups: gmail, google_calendar, google_drive, github, linear, apple-calendar, apple-reminders, apple-contacts, knotport_chat, knotport_tasks, knotport_collab, knotport_network, host_mcp.'
    ],
    flagHelp: {
      repo: '--repo <owner/name>     A repository it may write to; repeatable',
      account: '--account <id>          An account it may act as; repeatable (default: any)',
      yes: '--yes                   Confirm without asking; for auto and apple- groups, only in a terminal'
    },
    examples: [
      'knotport mcp grant claude gmail read',
      'knotport mcp grant codex github auto --repo owner/repo'
    ]
  },
  {
    path: ['mcp', 'manage'],
    summary: 'Serve a service through Knotport although the agent has its own way to it',
    usage: 'knotport mcp manage <client|agent> <group> [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'client', 'group'],
    positionalArgs: ['client', 'group'],
    notes: ["Knotport never turns the agent's own server off; it sees both until you do."],
    examples: ['knotport mcp manage claude github']
  },
  {
    path: ['mcp', 'yield'],
    summary: "Leave a service to the agent's own server again",
    usage: 'knotport mcp yield <client|agent> <group> [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'client', 'group'],
    positionalArgs: ['client', 'group'],
    examples: ['knotport mcp yield claude github']
  },
  {
    path: ['mcp', 'doctor'],
    summary: 'Check that attached agents can reach Knotport and their accounts',
    usage: 'knotport mcp doctor [<client|agent>] [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'client'],
    positionalArgs: ['client'],
    notes: ['Exits 1 when something needs fixing. The output holds no token.'],
    examples: ['knotport mcp doctor']
  }
]
