import { openBotSettings } from '@/components/bots/bot-settings-open'
import { isMacUserAgent } from '@/app-shell/platform/user-agent-platform'
import { isLocalDesktopHost } from '@/app-shell/platform/web-client-location'
import { useTranslate } from '@/i18n/use-translate'
import { useStructuredAgentSessionHostCapabilityState } from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability'
import { NATIVE_OWNER_EXECUTION_CAPABILITY } from '../../../../shared/security/github-broker-contract'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import { botHomeOfSession } from '../../../../shared/bots/bot-home-of'
import { botProjectGitHubIssueRepository } from '../../../../shared/bots/bot-project-context'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { AGENT_CHAT_PERMISSION_MODE_OPTION_ID } from '../../../../shared/agent-launch/permissions/agent-chat-permission-mode-option-id'
import type { SessionOptionDescriptor } from '../../../../shared/native-chat/input/native-chat-session-options'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'

/** A first-use hint for the owner; the broker makes its own authorization decision. */
export function NativeChatBotGithubSetup({
  bot,
  sessionId,
  agent,
  target,
  options
}: {
  bot: Bot | null
  sessionId: string
  agent: string
  target: RuntimeClientTarget
  options: readonly SessionOptionDescriptor[]
}): React.JSX.Element | null {
  const t = useTranslate()
  const nativeOwner = useStructuredAgentSessionHostCapabilityState(
    target.kind === 'local' ? target : null,
    NATIVE_OWNER_EXECUTION_CAPABILITY
  )
  const hasEligibleRepo = useAppStore((state) => {
    const project = state.projects.find((entry) => entry.id === bot?.projectId)
    return Boolean(
      project && state.repos.some((repo) => botProjectGitHubIssueRepository(project, repo))
    )
  })
  const permission = options.find((entry) => entry.id === AGENT_CHAT_PERMISSION_MODE_OPTION_ID)
  if (
    nativeOwner === 'supported' ||
    !bot ||
    bot.paused ||
    bot.shareViewer ||
    bot.agent !== 'codex' ||
    bot.projectGitHubIssueRepo !== undefined ||
    bot.hostId !== LOCAL_EXECUTION_HOST_ID ||
    botHomeOfSession(bot, sessionId) !== 'owner' ||
    agent !== 'codex' ||
    target.kind !== 'local' ||
    !isMacUserAgent() ||
    !isLocalDesktopHost() ||
    !hasEligibleRepo ||
    permission?.kind.type !== 'select' ||
    permission.kind.currentValue !== 'full-access'
  ) {
    return null
  }
  return (
    <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-wrap items-baseline gap-x-2 px-4 pb-1 text-xs text-muted-foreground">
      <span>
        {t(
          'bots.settingsView.projectGitHubIssuesChatSetup',
          'For brokered GitHub access, choose a repository under Project → GitHub issues in Bot settings. You can also use the repository’s project chat.'
        )}
      </span>
      <button
        type="button"
        className="text-foreground underline underline-offset-2"
        onClick={() => openBotSettings(bot.id)}
      >
        {t('quickTips.botsItems.openBotSettings', 'Open Bot settings')}
      </button>
    </div>
  )
}
