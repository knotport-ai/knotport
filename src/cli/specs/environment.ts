import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import { LOCAL_COMMAND_FLAGS } from '../arguments/args'

export const ENVIRONMENT_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['host', 'name'],
    summary: 'Show or set the name this Knotport runtime reports to connected clients',
    usage: 'knotport host name [--name <name>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'name'],
    notes: [
      'With --name, updates the answering runtime over its authenticated connection. Use an empty value to return to the detected computer name.',
      'Without --name, prints the name and platform the answering runtime reports.'
    ],
    examples: ['knotport host name', 'knotport host name --name build-server']
  },
  {
    path: ['host', 'list'],
    summary: 'List every machine this Knotport host can target, and how to name each one',
    usage: 'knotport host list [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS],
    notes: [
      'Answers "what can I target and what do I pass" in one place: this machine, the SSH targets registered on it, and the Knotport servers paired with it.',
      'The three kinds are reached differently. A paired Knotport server is a connection, selected with --environment <name>. An SSH target is a machine the connected Knotport host reaches, selected with --host ssh:<id>. Passing one where the other belongs is the most common way to get an empty or missing-host answer.',
      'Commands that take --host also accept any name this list prints, such as --host "this machine" or --host <ssh-target-name> (except `knotport host rm`, which takes only the ssh:<target-id> form). A name two hosts share is refused with the exact flag for each.',
      'SSH rows include the detected remote platform after that target has connected (linux, darwin, or win32); disconnected or older targets report platform unknown.',
      'SSH rows also include whether the target is currently connected and its lifecycle status when known.',
      'Paired-server rows come from the pairing store and report platform unknown; ask one server directly with `knotport host name --environment <name>`.',
      "SSH targets are read from this machine's own Knotport runtime, so this lists that machine's targets and not another server's. Run `knotport host list` on the other machine to see the targets registered there.",
      '--environment and --pairing-code are rejected rather than ignored: paired servers come from this machine\u2019s pairing store, so a routed answer would describe two machines at once.',
      'To see which of these hosts a project is set up on, run `knotport project setups --environment local` for this machine and `knotport project setups --environment <id>` for each paired server.'
    ],
    examples: ['knotport host list', 'knotport host list --json']
  },
  {
    path: ['host', 'rm'],
    destructive: true,
    summary: 'Remove one saved SSH target from this Knotport host',
    usage: 'knotport host rm --host ssh:<target-id> [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'host'],
    notes: [
      'Removes the target the same way Settings does: its connection closes, and the passive ~/.ssh/config import does not add the alias back. Restore removed hosts in Settings brings it back.',
      'Takes only the --host ssh:<target-id> form that `knotport host list` prints. This machine and paired Knotport servers are refused; remove a paired server with `knotport environment rm --environment <id-or-name> --yes`.',
      '--environment and --pairing-code are rejected rather than ignored: SSH targets are removed from this machine\u2019s own Knotport runtime.'
    ],
    examples: [
      'knotport host rm --host ssh:ssh-1783599077486-fyasux',
      'knotport host rm --host ssh:ssh-1783599077486-fyasux --json'
    ]
  },
  {
    path: ['environment', 'add'],
    summary: 'Save a remote Knotport runtime environment from a pairing code',
    usage: 'knotport environment add --name <name> --pairing-code <code> [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'pairing-code', 'name'],
    examples: [
      'knotport environment add --name work-laptop --pairing-code knotport://pair?code=...'
    ]
  },
  {
    path: ['environment', 'list'],
    summary: 'List the Knotport servers paired with this machine',
    usage: 'knotport environment list [--check] [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'check'],
    flagHelp: {
      check: '--check                Dial every server and add a STATUS column (online or offline)'
    },
    notes: [
      'Prints one row per saved server: its id, name, whether it is the default host for new projects, how this machine reaches it, and when it was last used.',
      'TRANSPORT is read from the saved pairing without dialing: relay, ssh-tunnel, wsl, loopback, lan, tailscale, public or custom.',
      '--check dials every server once, in parallel, and adds a STATUS column (online, or offline with the reason). Without it the listing never touches the network, so it works offline.',
      'DEFAULT comes from the Knotport running on this machine. While it is not running the column shows ? and --json reports defaultHostKnown: false.',
      'Answers from this machine\u2019s pairing store. --environment and --pairing-code are rejected rather than ignored, because there is no other host that could answer.'
    ],
    examples: [
      'knotport environment list',
      'knotport environment list --check',
      'knotport environment list --json'
    ]
  },
  {
    path: ['environment', 'show'],
    summary: 'Show one saved Knotport runtime environment',
    usage: 'knotport environment show --environment <selector> [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'environment']
  },
  {
    path: ['environment', 'rm'],
    destructive: true,
    summary: 'Remove one paired Knotport server from this machine',
    usage: 'knotport environment rm --environment <id-or-name> --yes [--force] [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'environment', 'yes', 'force'],
    flagHelp: {
      environment:
        '--environment <id-or-name>  The saved server to remove; pass the id when a name is shared',
      yes: '--yes                  Confirm the removal; without it nothing is removed',
      force: '--force                Also allow removing the default host for new projects'
    },
    notes: [
      'Requires --yes. Without it nothing is removed: the command names the server it resolved and prints the exact command that confirms.',
      '--environment takes the id or the name from `knotport environment list`; here it selects the server to remove and does not route the command. A name two saved servers share is refused with the id of each, so pass the id.',
      'Removal deletes the saved pairing credential from this machine. A running Knotport app then closes the server\u2019s connections and port forwards and clears its cached sessions, layouts and browser storage, the same as Remove in Settings > Remote Knotport Servers. If the app is closed it does so the next time it starts.',
      'The default host for new projects is refused unless --force is also given; the default then returns to this computer.',
      'The server keeps listing this computer\u2019s access until it is revoked there. The command prints the `knotport pair revoke <id> --yes` to run on that server.',
      'A server Knotport manages over SSH or WSL is refused: use `knotport environment stop` or `knotport environment forget`.'
    ],
    examples: [
      'knotport environment rm --environment work-mac --yes',
      'knotport environment rm --environment 6f1c2f0e-58c1-4f0c-9d5e-2b1f4f6f7a10 --yes --json',
      'knotport environment rm --environment build-box --yes --force'
    ]
  }
]
