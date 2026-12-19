import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

/** `knotport bot fallbacks`: the agents a bot moves to, in order, when its primary cannot answer. */
export const BOT_FALLBACK_SPECS: CommandSpec[] = [
  {
    path: ['bot', 'fallbacks'],
    summary: "Show a bot's primary agent and the agents it falls back to, in order",
    usage: 'knotport bot fallbacks --bot <name> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot'],
    notes: [
      'Each step lists its agent with the model and effort picked for it. When the primary hits a usage limit, keeps rate limiting, stays unavailable, needs to sign in again or cannot start, a chat moves to the first ready fallback with its own model and effort.',
      'Without fallbacks, a chat moves to any ready, signed-in agent with the most room left, as before.'
    ]
  },
  {
    path: ['bot', 'fallbacks', 'set'],
    summary: "Replace a bot's ordered fallbacks, or clear them",
    usage:
      'knotport bot fallbacks set --bot <name> (--fallback <agent>[,model=<id>][,effort=<level>]... | --clear) [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot', 'fallback', 'clear'],
    repeatableFlags: ['fallback'],
    booleanFlags: ['clear'],
    notes: [
      'Repeat --fallback in the order to try them, at most 4. Each names an agent other than the primary, once: for example --fallback codex,model=gpt-6.3,effort=high --fallback gemini.',
      'A conversation can still pin its own model on the owner’s computer; its pick comes first there.'
    ]
  }
]
