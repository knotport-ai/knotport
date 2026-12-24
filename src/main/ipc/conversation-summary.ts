// `/summarize`: one bounded, tool-free call to your own Bot's model. The summary comes back to the
// window that asked and nowhere else; posting it to the chat is a separate, explicit send.
import { ipcMain } from 'electron'
import {
  CONVERSATION_SUMMARY_CHANNEL,
  ConversationSummaryInputWire,
  conversationSummaryPrompt,
  readConversationSummary,
  type ConversationSummaryResult
} from '../../shared/conversations/conversation-summary'
import { resolvePrivateCopilotBot } from '../people/private-copilot/private-copilot-superagent'
import {
  runLocalBotGeneration,
  type LocalBotGenerationDeps
} from '../text-generation/local-bot-generation'
import { isTrustedUIRendererMainFrame } from './ui'

const SUMMARY_TIMEOUT_MS = 60_000

export function registerConversationSummaryIpc(
  account: () => string | null,
  deps: LocalBotGenerationDeps
): void {
  const running = new Map<string, AbortController>()
  ipcMain.handle(
    CONVERSATION_SUMMARY_CHANNEL,
    async (event, raw: unknown): Promise<ConversationSummaryResult> => {
      if (!isTrustedUIRendererMainFrame(event)) {
        return { ok: false, error: 'failed' }
      }
      const input = ConversationSummaryInputWire.safeParse(raw)
      if (!input.success || account() !== input.data.expectedAccountId) {
        return { ok: false, error: 'failed' }
      }
      const { conversationId, botId, messages } = input.data
      const bot = resolvePrivateCopilotBot(deps.listLocalBots?.() ?? [], botId)
      // A named Bot is the one the person chose to read this chat, so never fall through to another.
      if (botId && bot?.id !== botId) {
        return { ok: false, error: 'no-bot' }
      }
      const key = JSON.stringify([event.sender.id, conversationId])
      running.get(key)?.abort()
      const controller = new AbortController()
      running.set(key, controller)
      try {
        const result = await runLocalBotGeneration({
          // The tool-free prose lane the private follow-ups use.
          operation: 'dictation-cleanup',
          prompt: conversationSummaryPrompt(messages),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(SUMMARY_TIMEOUT_MS)]),
          preferredBotId: botId ?? null,
          deps
        })
        if (result.status === 'unconfigured') {
          return { ok: false, error: 'no-bot' }
        }
        const text = result.status === 'ok' ? readConversationSummary(result.text) : null
        return text
          ? { ok: true, text, botName: bot?.name ?? null }
          : { ok: false, error: 'failed' }
      } catch {
        return { ok: false, error: 'failed' }
      } finally {
        if (running.get(key) === controller) {
          running.delete(key)
        }
      }
    }
  )
}
