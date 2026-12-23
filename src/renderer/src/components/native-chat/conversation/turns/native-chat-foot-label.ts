import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type { AgentSessionTurnRetryActivity } from '../../../../../../shared/agent-session/agent-session-wire'
import type { NativeChatToolCallBlock } from '../../../../../../shared/native-chat/native-chat-types'
import { NATIVE_CHAT_ASK_ROW_COPY } from '../../../../../../shared/native-chat/input/questions/native-chat-ask-row'
import { describeLatestToolCall } from '../../../../../../shared/native-chat/tools/native-chat-tool-activity'
import { mcpToolIdentity } from '../../../../../../shared/native-chat/tools/native-chat-tool-identity'
import { nativeChatToolLineLabel } from '../../../../../../shared/native-chat/tools/native-chat-tool-line-label'
import { describeNativeChatRetryStatus } from '../../../../../../shared/native-chat/transcript/turns/native-chat-retry-status'
import type { NativeChatFootLabel } from '../../../../../../shared/native-chat/transcript/turns/native-chat-turn-foot-status'
import { nativeChatToolRowVerb } from '../../tools/lines/native-chat-tool-line-label'

// Literal keys with literal fallbacks: a dynamic key registers no catalog reference.
function statusLabel(
  key: Extract<NativeChatFootLabel, { source: 'status' }>['key'],
  t: Translate = translate
): string {
  switch (key) {
    case 'thinking':
      return t('components.native-chat.status.thinking', 'Thinking')
    case 'stopping':
      return t('components.native-chat.status.stopping', 'Stopping…')
    case 'working':
      return t('components.native-chat.status.working', 'Working…')
  }
}

function retryStatusLabel(
  retry: AgentSessionTurnRetryActivity,
  remainingSeconds: number,
  t: Translate = translate
): string {
  const described = describeNativeChatRetryStatus(retry, remainingSeconds)
  const params = {
    ...(described.duration !== undefined ? { duration: described.duration } : {}),
    ...(described.attempt !== undefined ? { attempt: described.attempt } : {}),
    ...(described.maxAttempts !== undefined ? { maxAttempts: described.maxAttempts } : {})
  }
  switch (described.key) {
    case 'rateLimitedRetryingInAttempts':
      return t(
        'components.native-chat.status.rateLimitedRetryingInAttempts',
        'Rate limited · retrying in {{duration}} ({{attempt}}/{{maxAttempts}})',
        params
      )
    case 'rateLimitedRetryingIn':
      return t(
        'components.native-chat.status.rateLimitedRetryingIn',
        'Rate limited · retrying in {{duration}}',
        params
      )
    case 'rateLimitedRetryingAttempts':
      return t(
        'components.native-chat.status.rateLimitedRetryingAttempts',
        'Rate limited · retrying ({{attempt}}/{{maxAttempts}})',
        params
      )
    case 'rateLimitedRetrying':
      return t('components.native-chat.status.rateLimitedRetrying', 'Rate limited · retrying')
    case 'serverBusyRetryingInAttempts':
      return t(
        'components.native-chat.status.serverBusyRetryingInAttempts',
        'Server busy · retrying in {{duration}} ({{attempt}}/{{maxAttempts}})',
        params
      )
    case 'serverBusyRetryingIn':
      return t(
        'components.native-chat.status.serverBusyRetryingIn',
        'Server busy · retrying in {{duration}}',
        params
      )
    case 'serverBusyRetryingAttempts':
      return t(
        'components.native-chat.status.serverBusyRetryingAttempts',
        'Server busy · retrying ({{attempt}}/{{maxAttempts}})',
        params
      )
    case 'serverBusyRetrying':
      return t('components.native-chat.status.serverBusyRetrying', 'Server busy · retrying')
  }
}

/** A call under way in the words its printed line will use once it ends. */
function runningToolLabel(call: NativeChatToolCallBlock, t: Translate): string {
  const line = nativeChatToolLineLabel(call)
  if (line.verb !== null) {
    return [nativeChatToolRowVerb(line.verb, t), line.target].filter(Boolean).join(' ')
  }
  const integration = mcpToolIdentity(call.name, call.mcpIdentity)
  return integration ? `${integration.server} / ${integration.tool}` : describeLatestToolCall(call)
}

export function nativeChatFootLabelText(
  label: NativeChatFootLabel,
  retrySeconds: number,
  t: Translate = translate
): string {
  switch (label.source) {
    case 'retry':
      return retryStatusLabel(label.retry, retrySeconds, t)
    case 'activity':
      return label.text
    case 'waiting':
      return t('components.native-chat.status.waitingFor', 'Waiting for {{agent}}…', {
        agent: label.agentName
      })
    case 'compacting':
      return t('components.native-chat.status.compacting', 'Compacting context…')
    case 'status':
      return statusLabel(label.key, t)
    case 'awaiting':
      return label.kind === 'approval'
        ? t('components.native-chat.status.waitingForApproval', 'Waiting for approval')
        : t('components.native-chat.ask.awaitingUnnamed', NATIVE_CHAT_ASK_ROW_COPY.awaitingUnnamed)
    case 'tool':
      return runningToolLabel(label.call, t)
    case 'tools':
      return t('components.native-chat.status.runningTools', 'Running {{count}} tools', {
        count: label.count,
        defaultValue_one: 'Running {{count}} tool'
      })
  }
}
