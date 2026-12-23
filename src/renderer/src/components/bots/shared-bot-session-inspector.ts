// Which of the owner's bots' hidden shared sessions the read-only view shows. The view is a sheet over the
// window, never a chat tab, so nothing here adds the session to a bot's chats.
import { create } from 'zustand'
import { sharedBotHostIdOf } from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import type { Bot } from '../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'

export type SharedBotSessionInspection = {
  bot: Bot
  sessionId: string
}

export const useSharedBotSessionInspector = create<{ open: SharedBotSessionInspection | null }>(
  () => ({ open: null })
)

/** Whether the bot is this person's own and runs on this computer: only its owner may read its session. */
export function canInspectSharedBotSession(bot: Bot | null | undefined): bot is Bot {
  return (
    bot?.hostId === LOCAL_EXECUTION_HOST_ID &&
    !bot.remoteBot &&
    !bot.shareViewer &&
    sharedBotHostIdOf(bot.id) === null
  )
}

export function inspectSharedBotSession(bot: Bot, sessionId: string): void {
  if (canInspectSharedBotSession(bot)) {
    useSharedBotSessionInspector.setState({ open: { bot, sessionId } })
  }
}

export function closeSharedBotSessionInspector(): void {
  useSharedBotSessionInspector.setState({ open: null })
}

/** The bot whose live run a row may show under it; undefined where the run isn't this person's to read. */
export function sharedBotRunInspection(own: boolean, bot: Bot | undefined): Bot | undefined {
  return own && canInspectSharedBotSession(bot) ? bot : undefined
}

/** Runs shown open under their rows. Kept here, not in the row, so scrolling one away keeps it open. */
export const useOpenBotRunTraces = create<{ runIds: ReadonlySet<string> }>(() => ({
  runIds: new Set()
}))

export function setBotRunTraceOpen(runId: string, open: boolean): void {
  useOpenBotRunTraces.setState(({ runIds }) => {
    const next = new Set(runIds)
    if (open) {
      next.add(runId)
    } else {
      next.delete(runId)
    }
    return { runIds: next }
  })
}
