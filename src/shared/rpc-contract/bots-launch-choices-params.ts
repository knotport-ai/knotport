// `bots.launchChoices`: the agents a bot can run on its host with each one's models and efforts, read
// by its owner's window and phone from what the host has saved. A phone renders its bot's model and
// effort pickers from it without negotiating structured chat sessions.
import * as z from 'zod'
import type { ChatUnavailableReason } from '../agent-launch/picker/agent-launch-picker-rows'
import type { BotAgent } from '../bot-types'
import type { BotAgentSetup } from '../bots/bot-agent-setup'
import type { BotLaunch } from '../bots/bot-launch'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { requiredString } from './rpc-param-primitives'

export const BotLaunchChoices = lazyZodSchema(() =>
  z
    .object({
      /** The bot whose setup the answer carries; its agents are listed even when they can't run here. */
      botId: requiredString('Missing bot id').optional()
    })
    .strict()
)

export type BotLaunchChoiceModel = {
  id: string
  label: string
  /** The model a chat starts on when the launch names none. */
  isDefault?: true
  /** An older model the desktop folds under its other models. */
  isLegacy?: true
  /** The reasoning efforts a bot's chats may pick on this model, in menu order; none when it offers
   *  no choice. Saved as the launch's `options.effort`. */
  efforts: string[]
  /** The effort a chat runs at when the launch names none. */
  defaultEffort?: string
}

export type BotLaunchChoiceAgent = {
  id: BotAgent
  label: string
  /** Whether a bot's chat can start on it here as it is now. */
  available: boolean
  /** Why not, as `bots.agentChoices` says it; absent while available. */
  unavailableReason?: ChatUnavailableReason | 'off'
  /** True when `models` is this host's saved listing for the agent; false when it has none saved
   *  yet, so they are Knotport's built-in list. */
  modelsListed: boolean
  models: BotLaunchChoiceModel[]
}

export type BotLaunchChoicesResult = {
  agents: BotLaunchChoiceAgent[]
  /** New bot's first pick on this host, as `bots.agentChoices` names it; null when none can run. */
  defaultAgent: BotAgent | null
  /** With `botId`: the bot's agent, launch and fallbacks as they are saved now. */
  bot?: {
    id: string
    agent: BotAgent
    launch?: BotLaunch
    fallbacks: BotAgentSetup[]
  }
}
