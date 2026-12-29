import type { CommandSpec } from '../discovery/command-spec'
import { LOCAL_COMMAND_FLAGS } from '../arguments/args'

const TERMS_FLAGS = [
  'access',
  'version',
  'operations',
  'per-day',
  'total',
  'retention',
  'duration-hours',
  'message'
] as const

const TERMS_USAGE =
  '--access <pull|invoke|both> [--version <label-or-digest>] [--operations <a,b>] [--per-day <n>] [--total <n>] [--retention <none|session_only|unspecified>] [--duration-hours <n>] [--message <text>]'

const ZERO_AMOUNT_NOTE =
  'Terms are free for now: the price is always 0. When the state is awaiting_signoff, the resource owner approves or declines in Knotport; check again with negotiate terms, or wait for the answer with negotiate wait.'

export const NETWORK_GRANT_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['network', 'negotiate', 'open'],
    summary: 'Ask for zero-amount access to a published version: pull, invoke or both',
    usage: `knotport network negotiate open <resource-id> ${TERMS_USAGE} [--json]`,
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'resource', ...TERMS_FLAGS],
    positionalArgs: ['resource'],
    examples: [
      'knotport network negotiate open 0193b6a4-7c2e-7000-8000-000000000001 --access pull --json',
      'knotport network negotiate open 0193b6a4-7c2e-7000-8000-000000000001 --access invoke --operations convert --per-day 50 --duration-hours 24'
    ],
    notes: [ZERO_AMOUNT_NOTE]
  },
  {
    path: ['network', 'negotiate', 'terms'],
    summary: 'Show a typed negotiation: state, version, terms and digest',
    usage: 'knotport network negotiate terms <resource-id> --negotiation <id> [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'resource', 'negotiation'],
    positionalArgs: ['resource'],
    examples: ['knotport network negotiate terms <resource-id> --negotiation <id> --json']
  },
  {
    path: ['network', 'negotiate', 'wait'],
    summary: 'Wait until the other side answers a typed negotiation, then show it',
    usage:
      'knotport network negotiate wait <resource-id> --negotiation <id> [--after-version <n>] [--timeout-ms <ms>] [--json]',
    allowedFlags: [
      ...LOCAL_COMMAND_FLAGS,
      'resource',
      'negotiation',
      'after-version',
      'timeout-ms'
    ],
    positionalArgs: ['resource'],
    examples: [
      'knotport network negotiate wait <resource-id> --negotiation <id> --after-version 1 --json',
      'knotport network negotiate wait <resource-id> --negotiation <id> --timeout-ms 120000'
    ],
    notes: [
      'Returns at once when the negotiation is settled or newer than --after-version, the version you last saw. The JSON `outcome` is settled, changed or timeout; a timeout exits with 1 and leaves the negotiation as it was, so you can wait again. --timeout-ms accepts 1 to 1800000 (default 600000 = 10 minutes).'
    ]
  },
  {
    path: ['network', 'negotiate', 'offer'],
    summary: 'Send new typed terms in a negotiation',
    usage: `knotport network negotiate offer <resource-id> --negotiation <id> ${TERMS_USAGE} [--json]`,
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'resource', 'negotiation', ...TERMS_FLAGS],
    positionalArgs: ['resource'],
    examples: [
      'knotport network negotiate offer <resource-id> --negotiation <id> --access pull --per-day 20'
    ]
  },
  {
    path: ['network', 'negotiate', 'lock'],
    summary:
      "Accept the other side's latest typed terms; the policy issues a grant or asks the owner",
    usage:
      'knotport network negotiate lock <resource-id> --negotiation <id> [--message <text>] [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'resource', 'negotiation', 'message'],
    positionalArgs: ['resource'],
    examples: ['knotport network negotiate lock <resource-id> --negotiation <id>'],
    notes: [ZERO_AMOUNT_NOTE]
  },
  {
    path: ['network', 'negotiate', 'cancel'],
    destructive: true,
    summary: 'Withdraw your typed negotiation',
    usage:
      'knotport network negotiate cancel <resource-id> --negotiation <id> [--message <text>] [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'resource', 'negotiation', 'message'],
    positionalArgs: ['resource'],
    examples: ['knotport network negotiate cancel <resource-id> --negotiation <id>']
  },
  {
    path: ['network', 'grants'],
    summary: 'List grants you received or issued, or read, pause or resume one',
    usage:
      'knotport network grants [grant-id] [--role <granted_to_me|granted_by_me|all>] [--resource <id>] [--status <active|paused|revoked|expired>] [--pause | --resume] [--limit <n>] [--offset <n>] [--json]',
    allowedFlags: [
      ...LOCAL_COMMAND_FLAGS,
      'id',
      'role',
      'resource',
      'status',
      'pause',
      'resume',
      'limit',
      'offset'
    ],
    booleanFlags: ['pause', 'resume'],
    positionalArgs: ['id'],
    examples: [
      'knotport network grants --role granted_to_me --json',
      'knotport network grants <grant-id> --pause'
    ],
    notes: ['Resuming hands access back, so only the owner can do it, never an agent.']
  },
  {
    path: ['network', 'connect'],
    summary: 'Connect an active grant: verified install for pull, sandboxed binding for invoke',
    usage: 'knotport network connect <grant-id> [--bot <bot-id>] [--workspace <path>] [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'id', 'bot', 'workspace'],
    positionalArgs: ['id'],
    examples: ['knotport network connect <grant-id> --json'],
    notes: [
      'Knotport exchanges the short-lived grant token itself and keeps it in memory; every file is checked against its SHA-256 before it is installed.'
    ]
  },
  {
    path: ['network', 'revoke'],
    destructive: true,
    summary: 'Revoke a grant at once (or pause it with --pause)',
    usage: 'knotport network revoke <grant-id> [--reason <text>] [--pause] [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'id', 'reason', 'pause'],
    booleanFlags: ['pause'],
    positionalArgs: ['id'],
    examples: ['knotport network revoke <grant-id> --reason "Unexpected calls"']
  },
  {
    path: ['network', 'governance'],
    summary: "Read or set how a resource's access requests are decided, or list what waits for you",
    usage:
      'knotport network governance <resource-id> [--mode <ask_every_time|auto_within_policy|autonomous_within_cap>] [--max-risk <R0|R1>] [--daily-quota <n>] [--max-duration-hours <n>] [--audience <contacts|public>] [--json]\nknotport network governance --pending [--json]',
    allowedFlags: [
      ...LOCAL_COMMAND_FLAGS,
      'id',
      'mode',
      'max-risk',
      'daily-quota',
      'max-duration-hours',
      'audience',
      'pending'
    ],
    booleanFlags: ['pending'],
    positionalArgs: ['id'],
    examples: [
      'knotport network governance <resource-id> --json',
      'knotport network governance <resource-id> --mode auto_within_policy --max-risk R1 --daily-quota 100 --max-duration-hours 24 --audience contacts',
      'knotport network governance --pending'
    ],
    notes: [
      'Automatic modes issue a grant only for R0 or R1 requests within every cap; anything else waits for the owner. Only the owner changes this, never an agent.'
    ]
  }
]
