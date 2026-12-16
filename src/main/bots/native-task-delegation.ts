// Shared native Delegate launch for reviewed tasks across Audio Listening and Private Copilot.
// Resolves a signed-in provider without mutating the target Bot and starts an independent sub-thread.
import type { Bot } from '../../shared/bot-types'
import { OWNER_ACTS_FOR, type BotRequestAsker } from '../../shared/bots/bot-acts-for'
import { botOnSetup } from '../../shared/bots/bot-agent-setup'
import { isBotSingleSession } from '../../shared/bots/chief-of-staff-policy'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import {
  closeBotSession,
  requireStructuredHost,
  runtimeBotChats,
  startBotSession
} from './bot-chat-session'
import { BotItemError } from './bot-item-error'
import { showBotSessionTab } from './bot-session-tab-show'
import { assertBotAllowsMultiChat } from './chief-of-staff/single-session-guard'
import { listeningProvider } from './listening-provider'

export const DELEGATION_SIGN_IN_REQUIRED_MESSAGE =
  'Sign in to an available provider before delegating.'

export function canDelegateLocalBot(bot: Bot): boolean {
  return bot.hostId === 'local' && !bot.shareViewer && !bot.paused && !isBotSingleSession(bot)
}

/**
 * Resolves a session-local signed-in launch for `target`.
 * Never dispatches to an unsigned-in or unavailable provider and never mutates `target`.
 */
export async function resolveDelegatedBotLaunch(
  runtime: KnotportRuntimeService,
  target: Bot,
  modelHint: string | null
): Promise<Bot> {
  if (!canDelegateLocalBot(target)) {
    throw new BotItemError('invalid_argument', 'Choose an active local Bot before delegating.')
  }
  assertBotAllowsMultiChat(target, 'extra')
  const setup = await listeningProvider(runtime, modelHint, target)
  if (!setup) {
    throw new BotItemError('invalid_argument', DELEGATION_SIGN_IN_REQUIRED_MESSAGE)
  }
  return botOnSetup(target, setup)
}

export type LaunchDelegatedSubthreadInput = {
  target: Bot
  modelHint: string | null
  title: string
  actsFor?: readonly BotRequestAsker[]
}

export type LaunchedDelegatedSubthread = {
  sessionId: string
  selectedBot: Bot
  providerAgent: Bot['agent']
  providerModel: string | null
}

/**
 * Starts an independent background native sub-thread on a verified signed-in launch.
 */
export async function launchDelegatedSubthread(
  runtime: KnotportRuntimeService,
  input: LaunchDelegatedSubthreadInput
): Promise<LaunchedDelegatedSubthread> {
  const selectedBot = await resolveDelegatedBotLaunch(runtime, input.target, input.modelHint)
  const sessionId = await startBotSession(runtime, selectedBot, {
    listeningLaunch: true,
    background: true,
    actsFor: {
      actsFor: [...(input.actsFor ?? OWNER_ACTS_FOR)]
    }
  })
  const trimmedTitle = input.title.trim()
  if (trimmedTitle) {
    await (
      await requireStructuredHost(runtime)
    )
      .setUserConversationName(sessionId, trimmedTitle, 'rename')
      .catch((error: unknown) =>
        console.warn('[bots] could not name a delegated conversation', error)
      )
  }
  return {
    sessionId,
    selectedBot,
    providerAgent: selectedBot.agent,
    providerModel: selectedBot.launch?.model ?? null
  }
}

export type DispatchDelegatedPrivateTaskInput = {
  target: Bot
  modelHint: string | null
  title: string
  scope: string
  sourceLink: string
  conversationTitle: string
  showTab?: boolean
}

export function buildDelegatedPrivateTaskPrompt(args: {
  scope: string
  sourceLink: string
  conversationTitle: string
}): string {
  return [
    'Prepare this private follow-up for the owner only.',
    'Do not post to the group or People chat and do not send anything externally.',
    'Keep execution steps in this thread and return a concise takeaway for the owner to review.',
    `Source chat: ${args.conversationTitle}`,
    `Source message link: ${args.sourceLink}`,
    '',
    args.scope.trim()
  ].join('\n')
}

/**
 * Launches a dedicated native sub-thread for a confirmed Group/People private task and
 * delivers the confirmed scope directly to that sub-thread (never into the active chat composer).
 */
export async function dispatchDelegatedPrivateTask(
  runtime: KnotportRuntimeService,
  input: DispatchDelegatedPrivateTaskInput
): Promise<LaunchedDelegatedSubthread> {
  const scope = input.scope.trim()
  if (!scope) {
    throw new BotItemError('invalid_argument', 'Review the task scope before delegating.')
  }
  const launched = await launchDelegatedSubthread(runtime, {
    target: input.target,
    modelHint: input.modelHint,
    title: input.title
  })
  try {
    await runtimeBotChats(runtime).sendToSession(
      launched.selectedBot.id,
      launched.sessionId,
      buildDelegatedPrivateTaskPrompt({
        scope,
        sourceLink: input.sourceLink,
        conversationTitle: input.conversationTitle
      })
    )
  } catch (error) {
    await closeBotSession(runtime, launched.sessionId).catch(() => undefined)
    throw error
  }
  if (input.showTab !== false) {
    await showBotSessionTab(runtime, launched.selectedBot, launched.sessionId).catch(
      (error: unknown) => console.warn('[bots] could not show delegated task tab', error)
    )
  }
  return launched
}
