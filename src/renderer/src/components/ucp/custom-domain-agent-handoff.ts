import { translate } from '@/i18n/i18n'
// Hands off custom domain DNS setup to an Agent/Bot chat with a structured brief
// containing the custom domain, CNAME target, TXT verification record, and verify step.
import { openBotChatWithDraft } from './ucp-bot-handoff'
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
  const result = await openBotChatWithDraft(payload.brief, {
    ...options,
    copiedMessage: translate(
      'ucp.dns.briefCopied',
      'DNS setup brief copied — paste it into an Agent chat to configure DNS.'
    ),
    copyFailedMessage: translate('ucp.dns.copyFailed', 'Could not copy the DNS setup brief.')
  })
  return { ...result, brief: payload.brief }
}
