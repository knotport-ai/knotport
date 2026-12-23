import { MobileSettingsPane } from '../mobile/MobileSettingsPane'
import { canPairMobile } from '../../mobile/mobile-availability'
import { useAppStore } from '@/store'
import { SessionHistorySettingsPane } from '../session-history/SessionHistorySettingsPane'
import { ArtifactsSettingsPane } from '../artifacts/ArtifactsSettingsPane'
import { AutomationsSettingsPane } from '../automations/AutomationsSettingsPane'
import { getGeneralSubPageTitle, getGeneralSubPageDescription } from '../general/general-sub-pages'
import { GeneralPane } from '../general/GeneralPane'
import { IntegrationsPane } from '../integrations/IntegrationsPane'
import { KnotportAccountSettingsPane } from '../accounts/knotport/KnotportAccountSettingsPane'
import { ServerKnotportAccountPane } from '../accounts/knotport/ServerKnotportAccountPane'
import { SettingsHostScopeUnavailableNotice } from '../host-scope/SettingsHostScopePicker'
import { SettingsSetupGuidePane } from '../setup-guide/SettingsSetupGuidePane'
import { SettingsSection } from '../section-layout/SettingsSection'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { getSettingsHostServerName, type SettingsRenderContext } from './settings-render-context'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { WorkspaceCleanupSettingsPane } from '../workspace-cleanup/WorkspaceCleanupSettingsPane'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'

export function renderKnotportAccountSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element | null {
  const { model, navigation, view } = context
  const serverName = getSettingsHostServerName(model, t)
  return model.showDesktopOnlySettings ? (
    <SettingsSection
      id="knotport-account"
      surface="open"
      title={t('auto.components.settings.knotportAccount.title', 'Knotport Account')}
      description={
        serverName === null
          ? t(
              'settings.knotportAccount.descriptionDesktop',
              'Manage your profile, sign-in options and devices.'
            )
          : t(
              'components.settings.knotportAccount.server.sectionDescription',
              'The Knotport account {{host}} runs as, for its bots’ Slack, GitHub, Linear and webhooks.',
              { host: serverName }
            )
      }
      searchEntries={navigation.getSectionSearchEntries('knotport-account')}
    >
      {!view.isSectionMounted('knotport-account') ? null : !model.settingsHostScope.available ? (
        <SettingsHostScopeUnavailableNotice />
      ) : model.settingsHostScope.target.kind === 'environment' ? (
        <SettingsGroup bodyClassName="py-4">
          <ServerKnotportAccountPane environmentId={model.settingsHostScope.target.environmentId} />
        </SettingsGroup>
      ) : (
        <KnotportAccountSettingsPane />
      )}
    </SettingsSection>
  ) : null
}

export function renderSetupGuideSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { navigation, view } = context
  return (
    <SettingsSection
      id="setup-guide"
      title={t('quickTips.settingsNav.label', 'Quick tips')}
      description={t(
        'settings.quickTipsDescription',
        'Learn the essentials of Knotport step by step.'
      )}
      searchEntries={navigation.getSectionSearchEntries('setup-guide')}
    >
      {view.isSectionMounted('setup-guide') ? <SettingsSetupGuidePane /> : null}
    </SettingsSection>
  )
}

export function renderGeneralSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { model, interactions, navigation, terminal, view } = context
  const page = model.settingsSearchQuery.trim() ? null : model.generalSubPage
  return (
    <SettingsSection
      id="general"
      parent={
        page
          ? {
              label: t('auto.components.settings.Settings.7807c11c4d', 'General'),
              onBack: () => void context.actions.scrollToSection('general')
            }
          : undefined
      }
      title={
        page
          ? getGeneralSubPageTitle(page, t)
          : t('auto.components.settings.Settings.7807c11c4d', 'General')
      }
      description={
        page
          ? getGeneralSubPageDescription(page, t)
          : t(
              'auto.components.settings.Settings.f9b77539fd',
              'Set preferences for tabs, workspaces and editing.'
            )
      }
      searchEntries={navigation.getSectionSearchEntries('general')}
    >
      {view.isSectionMounted('general') ? (
        <GeneralPane
          subPage={model.generalSubPage}
          onSelectSubPage={(page, sectionId) => {
            if (sectionId) {
              useAppStore
                .getState()
                .openSettingsTarget({ pane: 'general', repoId: null, sectionId })
              return
            }
            model.setGeneralSubPage(page)
            model.setHighlightedSettingsTarget(null)
            model.setSettingsSearchQuery('')
            interactions.contentScrollRef.current?.scrollTo({ top: 0 })
          }}
          settings={model.settings}
          updateSettings={model.updateSettings}
          hostScope={model.settingsHostScope}
          fontSuggestions={model.terminalFontSuggestions}
          onRequestFontSuggestions={interactions.requestFontSuggestions}
          wslSupportedPlatform={terminal.localWslSupportedPlatform}
          wslAvailable={terminal.localWindowsRuntimeCapabilities.wslAvailable}
          wslDistros={terminal.localWindowsRuntimeCapabilities.wslDistros}
          wslCapabilitiesLoading={terminal.localWindowsRuntimeCapabilities.isLoading}
        />
      ) : null}
    </SettingsSection>
  )
}

export function renderIntegrationsSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { model, navigation, view } = context
  return (
    <SettingsSection
      id="integrations"
      surface="open"
      title={t('settings.connections.title', 'Connections')}
      description={t(
        'settings.connections.description',
        'Accounts, agents and MCP servers this computer shares.'
      )}
      searchEntries={navigation.getSectionSearchEntries('integrations')}
    >
      {view.isSectionMounted('integrations') ? (
        <IntegrationsPane hostScope={model.settingsHostScope} />
      ) : null}
    </SettingsSection>
  )
}

export function renderMobileSettingsSection(
  { model, navigation, view }: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element | null {
  if (!model.showDesktopOnlySettings || !canPairMobile()) {
    return null
  }
  return (
    <SettingsSection
      id="mobile"
      surface="open"
      title={t('settings.phoneAndGateways.title', 'Phone & Gateways')}
      description={t(
        'auto.components.settings.MobileSettingsPane.174f4a3c6d',
        'Control terminals and agents from your phone.'
      )}
      searchEntries={navigation.getSectionSearchEntries('mobile')}
    >
      {view.isSectionMounted('mobile') ? <MobileSettingsPane /> : null}
    </SettingsSection>
  )
}

export function renderAutomationsSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { model, navigation, view } = context
  return (
    <SettingsSection
      id="automations"
      title={t('auto.components.settings.automations.title', 'Automations')}
      description={t(
        'auto.components.settings.automations.description',
        'Schedule agent tasks and choose whether to show Automations.'
      )}
      searchEntries={navigation.getSectionSearchEntries('automations')}
    >
      {view.isSectionMounted('automations') ? (
        <AutomationsSettingsPane settings={model.settings} updateSettings={model.updateSettings} />
      ) : null}
    </SettingsSection>
  )
}

export function renderArtifactsSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { model, navigation, view } = context
  return (
    <SettingsSection
      id="artifacts"
      title={t('auto.components.settings.artifacts.title', 'Network')}
      badge="Beta"
      description={t(
        'auto.components.settings.artifacts.description',
        'Publish to Knotport Network and manage shared links.'
      )}
      searchEntries={navigation.getSectionSearchEntries('artifacts')}
    >
      {view.isSectionMounted('artifacts') ? (
        <ArtifactsSettingsPane
          hostScope={model.settingsHostScope}
          settings={model.settings}
          updateSettings={model.updateSettings}
        />
      ) : null}
    </SettingsSection>
  )
}

export function renderSessionHistorySettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { model, navigation, view } = context
  return (
    <SettingsSection
      id="session-history"
      title={t('sessionHistory.settings.title', 'Agent Session Search')}
      description={t(
        'sessionHistory.settings.description',
        'Search agent activity on this computer and paired Knotport servers.'
      )}
      searchEntries={navigation.getSectionSearchEntries('session-history')}
    >
      {view.isSectionMounted('session-history') ? (
        <SessionHistorySettingsPane
          settings={model.settings}
          updateSettings={model.updateSettingsOrThrow}
        />
      ) : null}
    </SettingsSection>
  )
}

export function renderWorkspaceCleanupSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element | null {
  const { model, navigation, view } = context
  // A paired browser's settings are its own; the cleanup rules live on the host it pairs with.
  return model.showDesktopOnlySettings ? (
    <SettingsSection
      id="workspace-cleanup"
      surface="open"
      title={t('components.settings.workspaceCleanup.title', 'Workspace Cleanup')}
      description={t(
        'components.settings.workspaceCleanup.description',
        'Knotport checks for unsaved work before removing workspaces.'
      )}
      searchEntries={navigation.getSectionSearchEntries('workspace-cleanup')}
    >
      {view.isSectionMounted('workspace-cleanup') ? (
        <WorkspaceCleanupSettingsPane
          // A change waiting on its preview belongs to the host it was made for.
          key={runtimeTargetEnvironmentId(model.settingsHostScope.target) ?? 'local'}
          hostScope={model.settingsHostScope}
          settings={model.settings}
          updateSettings={model.updateSettingsOrThrow}
        />
      ) : null}
    </SettingsSection>
  ) : null
}
