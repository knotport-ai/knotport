// Start, Dismiss and Look now for a bot's Up next, through its host.
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { openBotHomeTab } from '@/lib/bot-catalog'
import { readHostBots } from '@/lib/bot-catalog-snapshot'
import { callBotRpc } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import { suggestionStartParams, type Suggestion } from '../../../../shared/bots/bot-look-around'
import { sayYes } from './bot-beside-confirmations'
import { botFailureMessage } from './bot-presentation'
import { openBotItem } from './items/bot-item-open'

/** The host's refusal code, from a runtime error's message. */
function refusalCode(error: unknown): string {
  return error instanceof Error ? error.message : ''
}

function lookNowRefusalText(code: string): string {
  if (code.includes('look_now_running')) {
    return translate('bots.upNext.lookNowRunning', 'Already looking around.')
  }
  if (code.includes('look_now_paused')) {
    return translate('bots.upNext.lookNowPaused', 'Turn the bot on to look around.')
  }
  return translate('bots.upNext.lookNowFailed', 'Could not start a look. Try again.')
}

/** What Start did, as its host says: `started` when the bot named has it, else `ask` for that bot's message
 *  box. `covered`: something open did it already, which is what it names. A host from before bots could hand
 *  each other work says only `ask`. */
type SuggestionStarted = {
  ask: string
  botId?: string
  started?: { itemUid: string | null; covered?: true }
}

/** Starts a suggestion as it is on screen, by the bot named there, or nothing: once it says something else its
 *  host refuses, and lists it anew. Opens the item it started in, or the one that did it already, or puts the
 *  request in the Home message box of the bot it is for, unsent. */
export async function startSuggestion(bot: Bot, item: Suggestion): Promise<void> {
  try {
    const { ask, botId, started } = await sayYes([item.id], (confirm) =>
      callBotRpc<SuggestionStarted>(bot, 'bots.suggestions.start', {
        ...suggestionStartParams(bot.id, item),
        ...confirm
      })
    )
    const starter = readHostBots(bot.hostId).find(({ id }) => id === botId) ?? bot
    if (!started) {
      await openBotHomeTab(starter, { draft: ask })
      return
    }
    if (starter.id !== bot.id || started.itemUid === null) {
      await openBotHomeTab(starter)
    }
    if (started.itemUid !== null) {
      openBotItem(starter, started.itemUid)
    }
    if (started.covered) {
      toast.message(translate('bots.goals.outcome.alreadyOpen', 'Already open'))
    }
  } catch (error) {
    console.error('Failed to start a suggestion:', error)
    // A refusal its host has words for, such as a paused bot, says what to do.
    toast.error(
      botFailureMessage(error) ??
        translate('bots.upNext.startFailed', 'That suggestion is no longer listed.')
    )
  }
}

export async function dismissSuggestion(bot: Bot, suggestionId: string): Promise<void> {
  try {
    await callBotRpc(bot, 'bots.suggestions.dismiss', {
      botId: bot.id,
      suggestionId
    })
  } catch (error) {
    console.error('Failed to dismiss a suggestion:', error)
  }
}

/** False when the host would not start one; it says why. */
export async function lookNow(bot: Bot): Promise<boolean> {
  try {
    await callBotRpc(bot, 'bots.lookAround.lookNow', { botId: bot.id })
    return true
  } catch (error) {
    toast.message(lookNowRefusalText(refusalCode(error)))
    return false
  }
}
