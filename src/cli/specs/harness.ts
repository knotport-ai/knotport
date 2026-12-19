import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import type { CommandSpec } from '../discovery/command-spec'

export const HARNESS_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['harness', 'profile'],
    summary: 'Show the harness profile a worker on an agent and model would run with, and why',
    usage:
      'knotport harness profile [--agent <id>] [--model <id>] [--harness-profile <frontier-native|guided>] [--refresh] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'agent', 'model', 'harness-profile', 'refresh'],
    booleanFlags: ['refresh'],
    notes: [
      'Resolution order: an explicit --harness-profile (explicit-flag); a measured override in the harness profile catalog (benchmark-override); the capabilities of the model in the live provider listing of the agent and the capability feed (live-catalog-capability); otherwise guided (fallback-guided).',
      'Models are classified by capabilities such as effort support and extended thinking, never by model names or version numbers, so a newly released model is classified as soon as its provider lists it.',
      'Without --agent, the default agent from Settings is used. Without --model, the default model of the live listing is classified.',
      'The catalog is cached in the Knotport user data folder and re-checked once its TTL passes; --refresh checks it now. Offline, the last good copy (or the copy bundled with Knotport) is used. Set KNOTPORT_HARNESS_PROFILE_FEED_URL to another https URL, or to off to stop refreshing.',
      'JSON includes the profile, reason, catalogSource, catalogUpdatedAt, the knobs the profile defines, and sources.catalog and sources.liveCatalog.',
      'Active profile knobs govern prompt guidance, first-run scripts, helper nesting depth, tool output limits, meter cadence, budgets, pacing, task-kind effort defaults, verification mode, and bounded verification retries.'
    ],
    examples: [
      'knotport harness profile --json',
      'knotport harness profile --agent codex --model <model-id> --refresh'
    ]
  }
]
