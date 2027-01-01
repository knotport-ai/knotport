// Who does a bot's longer work (code, web checks, research): workers it starts, so its chat stays free to
// talk, or the bot itself. The owner sets it per bot, else the computer's default holds, else workers.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const BOT_CODE_WORK_CHOICES = ['workers', 'self'] as const
export type BotCodeWork = (typeof BOT_CODE_WORK_CHOICES)[number]
export const BotCodeWorkSchema = lazyZodSchema(() => z.enum(BOT_CODE_WORK_CHOICES))

/** What the choice is called wherever a person reads it. */
export const BOT_CODE_WORK_NAME = 'Use worker agents'

export const BOT_CODE_WORK_REFUSAL = `Only your owner can change "${BOT_CODE_WORK_NAME}": in Knotport's bot settings, or by asking you in their own chat. Nothing was changed.`

export type BotCodeWorkDefault = { botCodeWork?: BotCodeWork }

/** A stored value nobody recognises reads as unset. */
export const normalizeBotCodeWork = (value: unknown): BotCodeWork | undefined =>
  BOT_CODE_WORK_CHOICES.find((choice) => choice === value)

/** The bot's own answer, else its computer's default, else workers. */
export function botCodeWork(
  bot: { codeWork?: BotCodeWork } | null | undefined,
  settings: BotCodeWorkDefault | null | undefined
): BotCodeWork {
  return (
    normalizeBotCodeWork(bot?.codeWork) ?? normalizeBotCodeWork(settings?.botCodeWork) ?? 'workers'
  )
}

/** Whether the owner still has to hear that a bot used a worker, and that it is theirs to change:
 *  `due` once a bot's first worker started, `told` after they answered or chose. Absent until then. */
export const BOT_WORKERS_INTRO_STATES = ['due', 'told'] as const
export type BotWorkersIntro = (typeof BOT_WORKERS_INTRO_STATES)[number]
export const BotWorkersIntroSchema = lazyZodSchema(() => z.enum(BOT_WORKERS_INTRO_STATES))

export const normalizeBotWorkersIntro = (value: unknown): BotWorkersIntro | undefined =>
  BOT_WORKERS_INTRO_STATES.find((state) => state === value)
