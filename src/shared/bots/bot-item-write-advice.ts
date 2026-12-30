// What a write tells its bot besides what it did: a quiet delivery that could not close its item yet. Advice
// only, in the slot a Needs you tip uses, so a CLI from before it prints the tip all the same.
import type { BotItemAskAdvice } from './bot-item-ask-advice'
import type { BotItemOpenWork } from './bot-item-open-work'

export type BotItemWriteAdviceCode =
  /** Delivered, but a PR, worker or wait on the item is still open. */
  | 'open_work'
  /** Delivered, but a question of the bot's own still waits on its owner. */
  | 'open_question'
  /** A delivery named a repository's pull request without its owner, and no known repository says whose. */
  | 'unresolved_pr'
  /** Added beside open items of the same chat that wait on the owner or were delivered. */
  | 'open_siblings'
  /** Added while another open item, its bot's or another one's, is already on what it links. */
  | 'same_work'
  /** An item closed as superseded still has a PR, worker or wait open. */
  | 'superseded_open_work'
  /** Set Waiting with nothing linked to wake the bot for it. */
  | 'no_wake'
  | BotItemAskAdvice['codes'][number]

export type BotItemWriteAdvice = {
  codes: BotItemWriteAdviceCode[]
  tip: string
  /** What is still open, with `open_work`. */
  openWork?: BotItemOpenWork
  /** The question still waiting (`e41`), with `open_question`. */
  openQuestion?: string
  /** Those items, newest change first, with `open_siblings`. */
  siblings?: BotItemSiblingView[]
}

export type BotItemSiblingView = { number: number; title: string }

/** Several notes on one write as one: every code, each tip on its own line. */
export function joinBotItemAdvice(
  parts: readonly (BotItemWriteAdvice | null)[]
): BotItemWriteAdvice | null {
  return parts.reduce<BotItemWriteAdvice | null>(
    (all, part) =>
      all && part
        ? { ...all, ...part, codes: [...all.codes, ...part.codes], tip: `${all.tip}\n${part.tip}` }
        : (all ?? part),
    null
  )
}

export function deliveryOpenWorkAdvice(
  number: number,
  openWork: BotItemOpenWork,
  lines: readonly string[]
): BotItemWriteAdvice {
  return {
    codes: ['open_work'],
    tip: [
      `Delivered, but item ${number} stays open while this is:`,
      ...lines,
      `Finish or wait for it, then close with \`knotport bot item done ${number}\`. Don't deliver the same result again.`
    ].join('\n'),
    openWork
  }
}

export function deliveryOpenQuestionAdvice(number: number, question: string): BotItemWriteAdvice {
  return {
    codes: ['open_question'],
    tip: `Delivered, but item ${number} still waits on your owner's answer to ${question}. If this result settles it, withdraw the question with \`knotport bot item set ${number} --status in-progress --comment 'Withdrawn: <why>'\`, then \`knotport bot item done ${number}\`.`,
    openQuestion: question
  }
}

const SIBLINGS_NAMED = 5

/** An add beside items it might belong with: listed for the bot to judge, never refused. */
export function openSiblingsAdvice(
  number: number,
  siblings: readonly BotItemSiblingView[]
): BotItemWriteAdvice {
  const more = siblings.length - SIBLINGS_NAMED
  return {
    codes: ['open_siblings'],
    tip: [
      'Added. This chat already has open items that were delivered or wait on your owner:',
      ...siblings.slice(0, SIBLINGS_NAMED).map((item) => `  #${item.number} ${item.title}`),
      ...(more > 0 ? [`  and ${more} more`] : []),
      `If this is the same work as one of them, deliver its next revision there and cancel ${number}. If ${number} replaces one, pass \`--supersedes <n>\` when you deliver it. If it is separate work, carry on.`
    ].join('\n'),
    siblings: siblings.slice(0, SIBLINGS_NAMED).map(({ number, title }) => ({ number, title }))
  }
}

/** An add on what an open item already links. Another bot's item is not this one's to read, so only that it
 *  is there is said. */
export function sameWorkAdvice(
  number: number,
  beside: { number: number } | null
): BotItemWriteAdvice {
  return {
    codes: ['same_work'],
    tip: beside
      ? `Added, but your open item #${beside.number} is already on what this links. Is it the same work? Then go on there and cancel ${number}.`
      : `Added, but another bot already has an open item on what this links. Is it the same work? Then cancel ${number} and leave it there.`
  }
}

export function supersededOpenWorkAdvice(
  number: number,
  openWork: BotItemOpenWork,
  lines: readonly string[]
): BotItemWriteAdvice {
  return {
    codes: ['superseded_open_work'],
    tip: [
      `Item ${number} closed as superseded with this still open:`,
      ...lines,
      'Stop or close what the new item does not need, and link the rest to it.'
    ].join('\n'),
    openWork
  }
}
