import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import { LOCAL_COMMAND_FLAGS } from '../arguments/args'

const SKILL_UPDATE_NOTE =
  'A copy that matches an older Knotport release and has only SKILL.md can update in place. ' +
  'A copy with extra files or other differences may be skipped.'
const SKILL_REPLACE_NOTE =
  'Use --force to replace skipped copies where possible. ' +
  'Knotport moves each copy it replaces, including any extra files, to ~/.agents/.knotport-skill-backups first, ' +
  'and prints where each one went.'

export const SKILL_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['skills', 'installed'],
    summary: 'List installed skill selectors',
    usage: 'knotport skills installed [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    notes: [
      'Lists discovery IDs and names without reading skill contents into the CLI.',
      'Package metadata is validated when the selected skills are shared.',
      'Use an exact ID or an unambiguous name with `knotport skills share --skill <selector>`.'
    ]
  },
  {
    path: ['skills', 'share'],
    summary: 'Publish explicitly selected installed skills behind one unlisted link',
    usage:
      'knotport skills share --skill <selector> [--skill <selector> ...] --bundle-name <name> ' +
      '[--release-notes <text>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'skill', 'bundle-name', 'release-notes'],
    repeatableFlags: ['skill'],
    notes: [
      'Requires the default-off permission in Settings → Network.',
      'The bundle name may be human-readable; Knotport converts it to a portable lowercase package name.',
      'Selectors are exact discovery IDs or unambiguous names from `knotport skills installed`.',
      'Only discovered skill directories can be selected; arbitrary paths and --all are not supported.',
      'The resulting link is unlisted. Anyone with it can inspect and install the bundle.'
    ],
    examples: [
      'knotport skills share --skill frontend --bundle-name "Frontend Skills"',
      'knotport skills share --skill frontend --skill testing --bundle-name "Team Toolkit" --json'
    ]
  },
  {
    path: ['skills', 'list'],
    summary: 'List version-matched skill guides bundled with this Knotport CLI',
    usage: 'knotport skills list [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    notes: [
      'Reads bundled guide metadata locally without contacting the Knotport runtime.',
      'With --json, prints a topics array of canonical names, one-line descriptions, and available intent cards with summaries and exact byte sizes.',
      'Use `knotport skills get <name> --card <card>` for a focused card, `knotport skills get <name>` for the compact guide, `--full` for its full reference package, or `knotport skills install` to install skills.'
    ]
  },
  {
    path: ['skills', 'get'],
    aliases: [['skills', 'show']],
    summary: 'Print a version-matched skill guide or intent card as Markdown',
    usage:
      'knotport skills get <topic> [--card <name> | --full | --reference <name>] [--profile <frontier-native|guided>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'topic', 'card', 'full', 'reference', 'references', 'profile'],
    positionalArgs: ['topic', 'card'],
    notes: [
      'Reads bundled guide content locally without contacting the Knotport runtime.',
      'Use --card <name> to print one focused intent card verbatim (bare name like start-a-worker or cards/start-a-worker.md); list available cards and sizes with `knotport skills list --json`.',
      'Prints the compact guide by default. Use --full to print the full guide with bundled references when provided.',
      'Use --reference <name> to print one bundled reference alone, which is what an action gate in the compact guide needs; --references lists the available names.',
      'A reference name may be given bare (recovery-and-cleanup) or as the guide spells it (references/recovery-and-cleanup.md).',
      'Use --profile frontier-native to strip guided-only process blocks, or --profile guided (default; also honors KNOTPORT_HARNESS_PROFILE) for the full guide.',
      'Use --json for a deterministic object containing canonical topic metadata and content.'
    ],
    examples: [
      'knotport skills get knotport-orchestration --card start-a-worker',
      'knotport skills get knotport-cli --card deliver-to-owner',
      'knotport skills get knotport-cli',
      'knotport skills get knotport-cli --profile frontier-native',
      'knotport skills get knotport-orchestration --full',
      'knotport skills get knotport-orchestration --references',
      'knotport skills get knotport-orchestration --reference recovery-and-cleanup'
    ]
  },
  {
    path: ['skills', 'install'],
    summary: 'Install bundled Knotport skills on this machine',
    usage:
      'knotport skills install [--skill <name>]... [--all] [--agent <name>[,<name>]] ' +
      '[--local] [--force] [--dry-run] [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'skill', 'all', 'agent', 'local', 'force', 'dry-run'],
    repeatableFlags: ['skill'],
    notes: [
      'Reads the bundled skill registry locally without contacting the Knotport runtime, ' +
        'and needs no network, Node, Git or npx.',
      'Writes the copy this Knotport build ships into the shared .agents/skills folder and ' +
        'links it into each detected agent\u2019s skills folder, the same way the app\u2019s ' +
        'Update skills does.',
      SKILL_UPDATE_NOTE,
      SKILL_REPLACE_NOTE,
      'Installs globally (all projects) by default. Use --local to install into the ' +
        'current project; it links only into agent folders the project already has.',
      'Targets the coding agents Knotport detects on this host. Use --agent <name>[,<name>...] ' +
        'to choose them yourself, or --agent universal for the shared folder alone.',
      'Use --dry-run to print what would change and the plan digest without writing; a ' +
        'real run plans again and writes only if the plan still matches.',
      'Exits 1 when a location failed or changed while it ran; skipped folders are warnings.',
      'Omit --skill and --all to list installable skill names.'
    ],
    examples: [
      'knotport skills install --skill knotport-cli --skill knotport-orchestration',
      'knotport skills install --skill knotport-cli --local',
      'knotport skills install --skill knotport-cli --agent claude,codex',
      'knotport skills install --all --dry-run'
    ]
  },
  {
    path: ['skills', 'update'],
    summary: 'Update Knotport skills to the version this Knotport build ships',
    usage:
      'knotport skills update [--skill <name>]... [--all] [--agent <name>[,<name>]] ' +
      '[--local] [--force] [--dry-run] [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'skill', 'all', 'agent', 'local', 'force', 'dry-run'],
    repeatableFlags: ['skill'],
    notes: [
      'Runs the same planner as `knotport skills install`, but only at locations that already ' +
        'hold the skill; it never adds a skill, or an existing skill for another agent.',
      SKILL_UPDATE_NOTE,
      SKILL_REPLACE_NOTE,
      'Use `knotport skills install` to add a skill for a newly detected agent.',
      'Updates the global install by default. Use --local to update the current project.',
      'Use --dry-run to print what would change and the plan digest without writing.',
      'With --json, both dry runs and real runs print the plan, and real runs the result.',
      'Omit --skill and --all to list updatable skill names.'
    ],
    examples: [
      'knotport skills update --all',
      'knotport skills update --skill knotport-cli --dry-run',
      'knotport skills update --all --force'
    ]
  }
]
