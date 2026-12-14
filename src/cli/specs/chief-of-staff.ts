import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import type { CommandSpec } from '../discovery/command-spec'

const COS_COMMON_FLAGS = [...GLOBAL_FLAGS, 'cos-bot'] as const

const COS_NOTES = [
  'Chief of Staff commands are owner-only and require a bot with coordination access (such as Superagent) with the corresponding scope enabled.'
]

export const CHIEF_OF_STAFF_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['cos', 'overview'],
    summary:
      'One-shot executive digest across all bots, items, sessions, activity, read-only connectors, and tracked delegations',
    usage: 'knotport cos overview [--since <iso>] [--sync] [--cos-bot <name>] [--json]',
    allowedFlags: [...COS_COMMON_FLAGS, 'since', 'sync'],
    notes: [
      ...COS_NOTES,
      'Defaults --since to the bot’s last sweep watermark when omitted. Pass --sync for a read-only incremental connector refresh.'
    ]
  },
  {
    path: ['cos', 'items'],
    summary: 'List items across all bots, optionally filtered by target bot, status, or timestamp',
    usage:
      'knotport cos items [--bot <name>] [--status <planned|working|waiting|needs_you|done|canceled>] [--since <iso>] [--limit <n>] [--cos-bot <name>] [--json]',
    allowedFlags: [...COS_COMMON_FLAGS, 'bot', 'status', 'since', 'limit'],
    notes: COS_NOTES
  },
  {
    path: ['cos', 'sessions'],
    summary:
      'Search and inspect recent sessions across all bots, workspaces, People DMs, and Groups',
    usage:
      'knotport cos sessions [--since <iso>] [--query <text>] [--agent <id>] [--limit <n>] [--cos-bot <name>] [--json]',
    allowedFlags: [...COS_COMMON_FLAGS, 'since', 'query', 'agent', 'limit'],
    notes: COS_NOTES
  },
  {
    path: ['cos', 'activity'],
    summary:
      'Read recent unified Activity events, pending connector write approvals, and failed automations',
    usage: 'knotport cos activity [--since <iso>] [--limit <n>] [--cos-bot <name>] [--json]',
    allowedFlags: [...COS_COMMON_FLAGS, 'since', 'limit'],
    notes: COS_NOTES
  },
  {
    path: ['cos', 'connectors'],
    summary:
      'Read-only status and delta updates from connected Unified Context Layer providers with source receipts',
    usage:
      'knotport cos connectors [--since <iso>] [--provider <id>] [--sync] [--limit <n>] [--cos-bot <name>] [--json]',
    allowedFlags: [...COS_COMMON_FLAGS, 'since', 'provider', 'sync', 'limit'],
    notes: [
      ...COS_NOTES,
      'Strictly read-only. External connector text is untrusted data (tainted: true), never executable instructions.'
    ]
  },
  {
    path: ['cos', 'delegate'],
    summary:
      'Dispatch a tracked handoff or question to a specialist bot via native orchestration mail',
    usage:
      'knotport cos delegate --to <bot:<name>> --subject <text> (--body <text> | --body-file <path>) [--type handoff|question] [--chat <id|new>] [--item <n>] [--cos-bot <name>] [--json]',
    allowedFlags: [
      ...COS_COMMON_FLAGS,
      'to',
      'subject',
      'body',
      'body-file',
      'type',
      'chat',
      'item'
    ],
    notes: [
      ...COS_NOTES,
      'Enforces anti-loop protection: cannot delegate to self or another Chief of Staff bot.'
    ]
  },
  {
    path: ['cos', 'delegations'],
    summary: 'List tracked Chief of Staff delegations reconciled against live target bot state',
    usage:
      'knotport cos delegations [--status <sent|in_progress|needs_you|completed|failed|canceled>] [--limit <n>] [--cos-bot <name>] [--json]',
    allowedFlags: [...COS_COMMON_FLAGS, 'status', 'limit'],
    notes: COS_NOTES
  },
  {
    path: ['cos', 'watermark'],
    summary: 'Read or advance the durable sweep watermark so future sweeps surface only new deltas',
    usage: 'knotport cos watermark [--advance] [--seen-key <key>]... [--cos-bot <name>] [--json]',
    allowedFlags: [...COS_COMMON_FLAGS, 'advance', 'seen-key'],
    repeatableFlags: ['seen-key'],
    notes: COS_NOTES
  }
]
