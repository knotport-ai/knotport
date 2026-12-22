// What a write tells its bot besides what it did: a quiet delivery that could not close its item yet. Advice
// only, in the slot a Needs you tip uses, so a CLI from before it prints the tip all the same.
import type { BotItemAskAdvice } from './bot-item-ask-advice'
import type { BotItemOpenWork } from './bot-item-open-work'

export type BotItemWriteAdviceCode =
  /** Delivered, but a PR, worker or wait on the item is still open. */
  | 'open_work'
  /** Delivered, but a question of the bot's own still waits on its owner. */
  | 'open_question'
  /** `--ask` came with a delivery that asks nothing. */
  | 'ask_not_posted'
  | BotItemAskAdvice['codes'][number]

export type BotItemWriteAdvice = {
  codes: BotItemWriteAdviceCode[]
  tip: string
  /** What is still open, with `open_work`. */
  openWork?: BotItemOpenWork
  /** The question still waiting (`e41`), with `open_question`. */
  openQuestion?: string
}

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

export const DELIVERY_ASK_NOT_POSTED_ADVICE: BotItemWriteAdvice = {
  codes: ['ask_not_posted'],
  tip: "Your owner does not accept deliveries here, so --ask was not posted. If they must approve this result, deliver with --needs-acceptance --why '<why>'."
}
