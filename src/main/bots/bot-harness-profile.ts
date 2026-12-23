// Which harness profile a bot session's launch renders its Tools and Rules with.
import {
  resolveProfileWithEnvOverride,
  type HarnessProfile,
  type HarnessProfileInput,
  type HarnessProfileResolution
} from '../../shared/harness/harness-profile'
import type { Bot } from '../../shared/bot-types'
import type { HarnessLiveModelCatalog } from '../../shared/harness/harness-model-capabilities'
import { botSessionAgent } from './bot-preamble'
import { BUNDLED_HARNESS_PROFILE_SNAPSHOT } from '../../shared/harness/harness-profile-catalog'

/** The same variable `knotport skills get` reads, so a bot's guides and preamble agree. */
export const BOT_HARNESS_PROFILE_ENV = 'KNOTPORT_HARNESS_PROFILE'

export type BotHarnessProfileContext = Omit<HarnessProfileInput, 'explicitProfile'>

/**
 * Resolves a bot session's harness profile using the shared harness profile resolver:
 * 1. Explicit `KNOTPORT_HARNESS_PROFILE` env override wins when valid (`frontier-native` or `guided`).
 * 2. Otherwise classifies per model using the catalog override, live provider listing, or curated feed.
 * 3. Falls back to `guided` when no model or capability evidence can decide.
 * Never alters a security boundary or boundary rule.
 */
export function resolveBotSessionHarnessProfile(
  env: Readonly<Record<string, string | undefined>> = process.env,
  context?: BotHarnessProfileContext
): HarnessProfileResolution {
  return resolveProfileWithEnvOverride(env, BOT_HARNESS_PROFILE_ENV, {
    agent: context?.agent ?? null,
    model: context?.model ?? null,
    catalog: context?.catalog ?? BUNDLED_HARNESS_PROFILE_SNAPSHOT,
    liveCatalog: context?.liveCatalog ?? null
  })
}

/** What a bot's launch knows of its model: the chat's own pick, else the bot's when the chat runs on
 *  the bot's agent; without either, the listing's default decides. */
export function botHarnessProfileContext(
  bot: Pick<Bot, 'agent' | 'launch'>,
  session: { provider?: string; options?: Readonly<Record<string, string>> },
  liveModelCatalog: ((agent: string) => HarnessLiveModelCatalog | null) | undefined
): BotHarnessProfileContext {
  const agent = botSessionAgent(bot.agent, session.provider)
  return {
    agent,
    model: session.options?.model ?? (agent === bot.agent ? bot.launch?.model : undefined) ?? null,
    liveCatalog: liveModelCatalog?.(agent) ?? null
  }
}

export function botSessionHarnessProfile(
  env: Readonly<Record<string, string | undefined>> = process.env,
  context?: BotHarnessProfileContext
): HarnessProfile {
  return resolveBotSessionHarnessProfile(env, context).profile
}
