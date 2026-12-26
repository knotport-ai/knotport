// Opens a Bot chat prefilled with a draft the owner reviews before sending: an assigned Bot first,
// then a Bot on this computer, then any. Without a Bot the draft is copied for an Agent chat.
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { openBotHomeTab, readBots, refreshBots } from '@/lib/bot-catalog'
import { useAppStore } from '@/store'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { ResolvedResource } from '../../../../shared/ucp/ucp-wire'
import {
  buildNetworkSearchBotBrief,
  buildUcpResourceBotBrief,
  type UcpResourceBotBriefInput
} from '../../../../shared/ucp/ucp-resource-bot-brief'

export type BotDraftHandoffResult = { mode: 'bot_chat' | 'clipboard'; botId?: string }

export async function openBotChatWithDraft(
  draft: string,
  options: {
    copiedMessage: string
    copyFailedMessage: string
    assignedBotIds?: readonly string[]
    onCloseSurface?: () => void
  }
): Promise<BotDraftHandoffResult> {
  let bots = readBots()
  if (bots.length === 0) {
    await refreshBots().catch(() => {})
    bots = readBots()
  }
  const assigned = new Set(options.assignedBotIds ?? [])
  const target =
    bots.find((bot) => assigned.has(bot.id)) ??
    bots.find((bot) => bot.hostId === LOCAL_EXECUTION_HOST_ID) ??
    bots[0] ??
    null

  if (target) {
    const store = useAppStore.getState()
    if (store.activeView === 'artifacts') {
      store.closeArtifactsPage()
    } else if (store.activeView === 'settings') {
      store.closeSettingsPage()
    }
    options.onCloseSurface?.()
    if (await openBotHomeTab(target, { draft })) {
      return { mode: 'bot_chat', botId: target.id }
    }
  }

  try {
    const write = window.api?.ui?.writeClipboardText
      ? window.api.ui.writeClipboardText(draft)
      : navigator.clipboard?.writeText(draft)
    await Promise.resolve(write)
    toast.success(options.copiedMessage)
  } catch {
    toast.error(options.copyFailedMessage)
  }
  return { mode: 'clipboard' }
}

/** "Start with Bot" on a Network resource: the Bot gets its address and listing as untrusted context. */
export function startBotWithNetworkResource(
  input: UcpResourceBotBriefInput,
  options?: { assignedBotIds?: readonly string[]; onCloseSurface?: () => void }
): Promise<BotDraftHandoffResult> {
  return openBotChatWithDraft(buildUcpResourceBotBrief(input), {
    ...options,
    copiedMessage: translate(
      'ucp.inspector.startWithBotCopied',
      'No Bot is set up yet, so the brief was copied. Paste it into an Agent chat.'
    ),
    copyFailedMessage: translate('ucp.inspector.startWithBotFailed', 'Could not open a Bot chat.')
  })
}

/** The Inspector's "Start with Bot": the seller's Bots are theirs, so this picks one of ours. */
export async function startBotWithResolvedResource(resolved: ResolvedResource): Promise<void> {
  await startBotWithNetworkResource({
    title: resolved.resource.title,
    uri: resolved.canonical_uri || null,
    httpsUrl: resolved.https_url || null,
    summary: resolved.resource.summary,
    capabilities: resolved.resource.capabilities ?? []
  })
}

/** "Ask a Bot" from an empty Discover search. */
export function askBotToSearchNetwork(query: string): Promise<BotDraftHandoffResult> {
  return openBotChatWithDraft(buildNetworkSearchBotBrief(query), {
    copiedMessage: translate(
      'artifacts.discover.askBotCopied',
      'No Bot is set up yet, so the request was copied. Paste it into an Agent chat.'
    ),
    copyFailedMessage: translate('ucp.inspector.startWithBotFailed', 'Could not open a Bot chat.')
  })
}
