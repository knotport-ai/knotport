import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import type { CommandSpec } from '../discovery/command-spec'

export const BOT_MEMORY_SPECS: CommandSpec[] = [
  {
    path: ['bot', 'memory', 'add'],
    summary: 'Add a typed memory entry to memory/ledger.jsonl',
    usage:
      'knotport bot memory add --text <text> [--kind <k>] [--scope <s>] [--valid-at YYYY-MM-DD] [--valid-until YYYY-MM-DD] [--note-ref <path>] [--bot <name>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'text',
      'kind',
      'scope',
      'valid-at',
      'valid-until',
      'note-ref',
      'bot'
    ]
  },
  {
    path: ['bot', 'memory', 'supersede'],
    summary: 'Atomically supersede an existing memory entry by stable ID',
    usage:
      'knotport bot memory supersede --id <id> --text <new-text> [--reason <text>] [--bot <name>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'id', 'text', 'reason', 'bot']
  },
  {
    path: ['bot', 'memory', 'edit'],
    summary: 'Edit an existing memory entry by stable ID',
    usage: 'knotport bot memory edit --id <id> --text <new-text> [--bot <name>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'id', 'text', 'bot']
  },
  {
    path: ['bot', 'memory', 'forget'],
    summary: 'Forget a memory entry by stable ID or exact fact text',
    usage:
      'knotport bot memory forget [--id <id> | --fact <text>] [--reason <text>] [--purge] [--bot <name>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'id', 'fact', 'reason', 'purge', 'bot'],
    booleanFlags: ['purge']
  },
  {
    path: ['bot', 'memory', 'search'],
    summary: 'Search bot memory ledger, notes, and journals via bilingual SQLite FTS5',
    usage:
      'knotport bot memory search --query <query> [--limit N] [--tier ledger|notes|journal] [--since YYYY-MM-DD] [--include-history] [--bot <name>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'query', 'limit', 'tier', 'since', 'include-history', 'bot'],
    booleanFlags: ['include-history']
  },
  {
    path: ['bot', 'memory', 'show'],
    summary: 'Show a memory entry with its full supersession lineage and provenance',
    usage: 'knotport bot memory show --id <id> [--bot <name>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'id', 'bot']
  },
  {
    path: ['bot', 'memory', 'log'],
    summary: 'Show recent events from memory/ledger.jsonl',
    usage: 'knotport bot memory log [--limit N] [--bot <name>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'limit', 'bot']
  },
  {
    path: ['bot', 'memory', 'revert'],
    summary: 'Owner-only: revert a ledger event by sequence number',
    usage: 'knotport bot memory revert --seq <seq> [--bot <name>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'seq', 'bot']
  },
  {
    path: ['bot', 'memory', 'consolidate'],
    summary: 'Run sleep-time memory consolidation (supports --dry-run)',
    usage: 'knotport bot memory consolidate [--dry-run] [--bot <name>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'dry-run', 'bot'],
    booleanFlags: ['dry-run']
  }
]
