import { BOT_ITEM_LIMITS } from '../../shared/bots/bot-items'
import { botItemWaitsOnOwner } from '../../shared/bots/bot-item-wait-reason'
import { BotItemError } from './bot-item-error'
import {
  assertBotItemCloseForceArgs,
  assertBotItemText,
  botItemWaitText,
  type BotItemSetInput
} from './bot-items-input'
import type { BotItemRecord } from './bot-items-schema'

export const WAIT_WORDS = {
  missing: "--status waiting needs --note '<what it waits on>'.",
  tooLong: `Keep the wait to one line (up to ${BOT_ITEM_LIMITS.wait} characters); put details in --comment.`
}

export function assertBotItemVersion(
  item: BotItemRecord,
  expectedVersion: number | undefined
): void {
  if (expectedVersion !== undefined && item.version !== expectedVersion) {
    throw new BotItemError(
      'item_changed',
      `Item ${item.number} changed since you looked. Read it with \`knotport bot item show ${item.number}\` and decide whether your update still applies.`
    )
  }
}

/** What `set` refuses from its input alone, before reading the item. */
export function assertBotItemSetInput(changes: BotItemSetInput): void {
  assertBotItemText('title', changes.title)
  assertBotItemText('description', changes.description)
  assertBotItemText('doneMeans', changes.doneMeans)
  assertBotItemText('note', changes.note)
  assertBotItemText('note', changes.reason)
  assertBotItemText('text', changes.comment)
  if (changes.force && changes.status !== 'done' && changes.status !== 'canceled') {
    throw new BotItemError(
      'invalid_argument',
      '--force goes with --status done or --status canceled.'
    )
  }
  if (changes.status === 'done' || changes.status === 'canceled') {
    assertBotItemCloseForceArgs({
      to: changes.status,
      note: changes.note,
      reason: changes.reason,
      force: changes.force
    })
  } else if (changes.reason !== undefined) {
    throw new BotItemError(
      'invalid_argument',
      '--reason goes with --status canceled, or with --status done --force.'
    )
  }
  if (
    changes.status === 'waiting' &&
    botItemWaitsOnOwner(botItemWaitText(changes.note, WAIT_WORDS))
  ) {
    // Waiting is for others: a wait on the owner's word hides it from them, and nothing wakes it.
    throw new BotItemError(
      'invalid_argument',
      "That waits on your owner, who only sees what is in Needs you. Ask instead: --status needs-you --intent decision|verify --ask '<question>'. Waiting is for another person, a reviewer, CI or a service."
    )
  }
  // Needs you is only for what the owner must answer; something to read is a comment or a delivery.
  if (changes.status === 'needs_you' && changes.ask === undefined) {
    throw new BotItemError(
      'invalid_argument',
      "--status needs-you needs at least one --ask '<question>'. To tell your owner something, use `knotport bot item comment`; to hand over a result, `knotport bot item deliver`."
    )
  }
  if (changes.ask !== undefined && changes.status !== 'needs_you') {
    throw new BotItemError('invalid_argument', '--ask goes with --status needs-you.')
  }
  if (changes.intent !== undefined && changes.status !== 'needs_you') {
    throw new BotItemError('invalid_argument', '--intent goes with --status needs-you.')
  }
  if (changes.comment !== undefined && changes.status === undefined) {
    throw new BotItemError(
      'invalid_argument',
      '--comment goes with --status; otherwise use `knotport bot item comment`.'
    )
  }
  if (changes.title !== undefined && !changes.title.trim()) {
    throw new BotItemError('invalid_argument', 'An item needs a title.')
  }
}
