import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import { AccountsPane } from '../accounts/AccountsPane'
import { getProviderAccountsOwnerKey } from '@/runtime/provider-accounts/observations/runtime-provider-accounts-client'
import { AgentsPane } from '../agents/AgentsPane'
import { ComputerUsePane } from '../computer-use/ComputerUsePane'
import { LinearAgentSkillPane } from '../skills/linear/LinearAgentSkillPane'
import { OrchestrationPane } from '../orchestration/OrchestrationPane'
import { VoicePane } from '../voice/VoicePane'
import { SettingsSection } from '../section-layout/SettingsSection'
import { McpServersSettings } from '../mcp-servers/McpServersSettings'
import { SettingsHostScopeUnavailableNotice } from '../host-scope/SettingsHostScopePicker'
import { LOCAL_SETTINGS_HOST_SCOPE } from '../host-scope/settings-host-scope'
import { wslHostDistroForTarget } from '@/runtime/provider-accounts/ownership/wsl-host-account-owner'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { getSettingsHostServerName, type SettingsRenderContext } from './settings-render-context'

export function renderAgentsSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { model, navigation, terminal, view } = context
  return (
    <SettingsSection
      id="agents"
      surface="open"
      title={t('auto.components.settings.Settings.8afa676615', 'Agents')}
      description={t(
        'auto.components.settings.Settings.ec1ba547f7',
        'Choose a default agent and customize launch commands.'
      )}
      searchEntries={navigation.getSectionSearchEntries('agents')}
    >
      {view.isSectionMounted('agents') ? (
        <AgentsPane
          settings={model.settings}
          updateSettings={model.updateSettings}
          hostScope={model.settingsHostScope}
          showDeleteAgentHistory
          wslSupportedPlatform={terminal.localWslSupportedPlatform}
          wslAvailable={terminal.localWindowsRuntimeCapabilities.wslAvailable}
          wslDistros={terminal.localWindowsRuntimeCapabilities.wslDistros}
          wslCapabilitiesLoading={terminal.localWindowsRuntimeCapabilities.isLoading}
        />
      ) : null}
    </SettingsSection>
  )
}

export function renderMcpServersSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { model, navigation, view } = context
  return (
    <SettingsSection
      id="mcp-servers"
      surface="open"
      title={model.mcpServerSubPage?.title ?? t('settings.mcpServers.title', 'MCP servers')}
      parent={
        model.mcpServerSubPage
          ? {
              label: t('settings.mcpServers.title', 'MCP servers'),
              onBack: () => model.setMcpServerSubPage(null)
            }
          : undefined
      }
      description={
        model.mcpServerSubPage
          ? null
          : t(
              'settings.mcpServers.description',
              'Choose which servers agents can use in new sessions.'
            )
      }
      searchEntries={navigation.getSectionSearchEntries('mcp-servers')}
    >
      {!view.isSectionMounted('mcp-servers') ? null : !model.settingsHostScope.available ? (
        <SettingsHostScopeUnavailableNotice />
      ) : (
        <McpServersSettings
          key={runtimeTargetEnvironmentId(model.settingsHostScope.target) ?? 'local'}
          target={model.settingsHostScope.target}
          subPage={model.mcpServerSubPage}
          onSubPage={model.setMcpServerSubPage}
        />
      )}
    </SettingsSection>
  )
}

export function renderAccountsSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { model, navigation, terminal, view } = context
  const wslHostDistro = wslHostDistroForTarget(
    model.settingsHostScope.target,
    model.runtimeEnvironments
  )
  return (
    <SettingsSection
      id="accounts"
      surface="open"
      title={t('auto.components.settings.Settings.4198aae333', 'AI Provider')}
      description={t(
        'auto.components.settings.Settings.21f09426ea',
        'Keep your existing logins or add accounts for quick switching.'
      )}
      searchEntries={navigation.getSectionSearchEntries('accounts')}
    >
      {!view.isSectionMounted('accounts') ? null : !model.settingsHostScope.available ? (
        <SettingsHostScopeUnavailableNotice />
      ) : wslHostDistro ? (
        // A WSL host's knotportd has no account services; this desktop owns its distro's accounts.
        <AccountsPane
          key={wslHostDistro ?? getProviderAccountsOwnerKey(model.settingsHostScope.target)}
          nativeAccounts={model.nativeAccounts}
          onAccountLocationChange={model.releaseNativeAccounts}
          settings={model.settings}
          updateSettings={model.updateSettings}
          updateSettingsOrThrow={model.updateSettingsOrThrow}
          hostScope={LOCAL_SETTINGS_HOST_SCOPE}
          wslHostDistro={wslHostDistro}
          wslSupportedPlatform={terminal.localWslSupportedPlatform}
          wslAvailable={terminal.localWindowsRuntimeCapabilities.wslAvailable}
          wslDistros={terminal.localWindowsRuntimeCapabilities.wslDistros}
          wslCapabilitiesLoading={terminal.localWindowsRuntimeCapabilities.isLoading}
        />
      ) : (
        <AccountsPane
          key={wslHostDistro ?? getProviderAccountsOwnerKey(model.settingsHostScope.target)}
          nativeAccounts={model.nativeAccounts}
          onAccountLocationChange={model.releaseNativeAccounts}
          settings={model.settings}
          updateSettings={model.updateSettings}
          updateSettingsOrThrow={model.updateSettingsOrThrow}
          hostScope={model.settingsHostScope}
          wslSupportedPlatform={terminal.runtimeWslSupportedPlatform}
          wslAvailable={terminal.windowsTerminalCapabilities.wslAvailable}
          wslDistros={terminal.windowsTerminalCapabilities.wslDistros}
          wslCapabilitiesLoading={terminal.windowsTerminalCapabilities.isLoading}
          accountOwnerPlatform={terminal.windowsTerminalCapabilities.hostPlatform}
        />
      )}
    </SettingsSection>
  )
}

export function renderOrchestrationSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { model, navigation, view } = context
  return (
    <SettingsSection
      id="orchestration"
      surface="open"
      title={t('auto.components.settings.Settings.00c3a7950d', 'Orchestration')}
      description={t(
        'auto.components.settings.Settings.475980f53d',
        'Choose how agents divide work and run tasks together.'
      )}
      searchEntries={navigation.getSectionSearchEntries('orchestration')}
    >
      {view.isSectionMounted('orchestration') ? (
        <OrchestrationPane
          hostScope={model.settingsHostScope}
          settings={model.settings}
          updateSettings={model.updateSettings}
        />
      ) : null}
    </SettingsSection>
  )
}

export function renderLinearSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element | null {
  const { model, navigation, view } = context
  return model.linearConnected ? (
    <SettingsSection
      id="linear"
      title={t('auto.components.settings.Settings.linearTitle', 'Linear')}
      description={t(
        'auto.components.settings.Settings.linearDescription',
        'Set up Linear and learn how agents can work on issues.'
      )}
      searchEntries={navigation.getSectionSearchEntries('linear')}
    >
      {view.isSectionMounted('linear') ? <LinearAgentSkillPane /> : null}
    </SettingsSection>
  ) : null
}

export function renderDesktopCapabilitySettingsSections(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element | null {
  const { model, navigation, view } = context
  const serverName = getSettingsHostServerName(model, t)
  return model.showDesktopOnlySettings ? (
    <>
      <SettingsSection
        id="computer-use"
        surface="open"
        title={t('auto.components.settings.Settings.3f3e11cb5d', 'Computer use')}
        description={t(
          'auto.components.settings.Settings.7118953f14',
          'Let agents control any app on this computer.'
        )}
        searchEntries={navigation.getSectionSearchEntries('computer-use')}
      >
        {view.isSectionMounted('computer-use') ? <ComputerUsePane /> : null}
      </SettingsSection>

      <SettingsSection
        id="voice"
        title={t('auto.components.settings.Settings.5063bb47a5', 'Voice')}
        description={
          serverName === null
            ? t(
                'components.settings.voice.pageDescription',
                'Set up dictation and choose your microphone.'
              )
            : t(
                'components.settings.voice.localOnlyNotice',
                'Talk instead of typing in any pane. These settings apply to this computer only; {{host}} keeps its own.',
                { host: serverName }
              )
        }
        searchEntries={navigation.getSectionSearchEntries('voice')}
      >
        {view.isSectionMounted('voice') ? (
          <VoicePane settings={model.settings} updateSettings={model.updateSettings} />
        ) : null}
      </SettingsSection>
    </>
  ) : null
}
