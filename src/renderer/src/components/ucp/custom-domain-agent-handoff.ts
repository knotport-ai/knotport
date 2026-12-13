import { translate } from '@/i18n/i18n'
// Hands off custom domain DNS setup to an Agent/Bot chat with a structured brief
// containing the custom domain, CNAME target, TXT verification record, and verify step.
import { toast } from 'sonner'
import { openBotHomeTab, readBots, refreshBots } from '@/lib/bot-catalog'
import { useAppStore } from '@/store'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import {
  buildCustomDomainAgentBrief,
  buildCustomDomainDnsRecords,
  type CustomDomainAgentBriefInput,
  type CustomDomainDnsRecords
} from '../../../../shared/ucp/ucp-wire'

export type CustomDomainAgentHandoffPayload = CustomDomainAgentBriefInput & {
  records: CustomDomainDnsRecords
  brief: string
}

export type CustomDomainAgentHandoffResult = {
  mode: 'bot_chat' | 'clipboard'
  botId?: string
  brief: string
}

export function createCustomDomainAgentHandoffPayload(
  input: CustomDomainAgentBriefInput
): CustomDomainAgentHandoffPayload {
  const records = buildCustomDomainDnsRecords(input.domain, {
    dnsTarget: input.dnsTarget,
    verificationToken: input.verificationToken
  })
  const brief = buildCustomDomainAgentBrief(input)
  return { ...input, records, brief }
}

/**
 * Opens an available Bot/Agent chat prefilled with the structured DNS setup brief.
 * Falls back to copying the brief to the clipboard when no Bot is configured yet.
 */
export async function delegateCustomDomainDnsToAgent(
  payload: CustomDomainAgentHandoffPayload,
  options?: {
    assignedBotIds?: readonly string[]
    onCloseSurface?: () => void
  }
): Promise<CustomDomainAgentHandoffResult> {
  let bots = readBots()
  if (bots.length === 0) {
    await refreshBots().catch(() => {})
    bots = readBots()
  }

  const assignedSet = new Set(options?.assignedBotIds ?? [])
  const targetBot =
    bots.find((bot) => assignedSet.has(bot.id)) ??
    bots.find((bot) => bot.hostId === LOCAL_EXECUTION_HOST_ID) ??
    bots[0] ??
    null

  if (targetBot) {
    const store = useAppStore.getState()
    if (store.activeView === 'artifacts') {
      store.closeArtifactsPage()
    } else if (store.activeView === 'settings') {
      store.closeSettingsPage()
    }
    options?.onCloseSurface?.()
    const opened = await openBotHomeTab(targetBot, { draft: payload.brief })
    if (opened) {
      return { mode: 'bot_chat', botId: targetBot.id, brief: payload.brief }
    }
  }

  try {
    const write = window.api?.ui?.writeClipboardText
      ? window.api.ui.writeClipboardText(payload.brief)
      : navigator.clipboard?.writeText(payload.brief)
    await Promise.resolve(write)
    toast.success(
      translate(
        'ucp.dns.briefCopied',
        'DNS setup brief copied — paste it into an Agent chat to configure DNS.'
      )
    )
  } catch {
    toast.error(translate('ucp.dns.copyFailed', 'Could not copy the DNS setup brief.'))
  }
  return { mode: 'clipboard', brief: payload.brief }
}
