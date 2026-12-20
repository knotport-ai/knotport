import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

// Separate from `knotport account` (agent accounts): this is the host's own Knotport account.
export const AUTH_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['auth', 'login'],
    summary: "Sign this host's Knotport in to your Knotport account",
    usage: 'knotport auth login [--org <id|name>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'org'],
    notes: [
      'Prints a link to open in any browser, and a code. Sign in there, check the page shows the same code, and approve; nothing is pasted back.',
      'The running Knotport on this host keeps the sign-in; this command never writes it. Start Knotport on this host first.',
      'Use --org to select an organization on the current account.'
    ],
    examples: ['knotport auth login', 'knotport auth login --org Acme']
  },
  {
    path: ['auth', 'status'],
    summary: "Show which Knotport account this host's Knotport is signed in to",
    usage: 'knotport auth status [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    notes: ['Exits 0 when signed in and 1 otherwise.'],
    examples: ['knotport auth status']
  },
  {
    path: ['auth', 'logout'],
    summary: "Sign this host's Knotport out of its Knotport account",
    usage: 'knotport auth logout [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    examples: ['knotport auth logout']
  }
]
