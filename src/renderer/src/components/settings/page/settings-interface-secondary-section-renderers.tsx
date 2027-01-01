import { StatsPane } from '../../stats/StatsPane'
import { AppearancePane } from '../appearance/AppearancePane'
import { ChatSettingsSection } from '../chat/ChatSettingsSection'
import { InputPane } from '../input/InputPane'
import { NotificationsPane } from '../notifications/NotificationsPane'
import { ServerNotificationsPane } from '../notifications/ServerNotificationsPane'
import { MyRhythmPane } from '../rhythm/MyRhythmPane'
import { ShortcutsPane } from '../shortcuts/ShortcutsPane'
import { SettingsSection } from '../section-layout/SettingsSection'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { getSettingsHostServerName, type SettingsRenderContext } from './settings-render-context'
import { SettingsHostScopeUnavailableNotice } from '../host-scope/SettingsHostScopePicker'

export function renderAppearanceSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { model, interactions, navigation, view } = context
  return (
    <SettingsSection
      id="appearance"
      title={t('auto.components.settings.Settings.2b4474780a', 'Appearance')}
      description={t(
        'auto.components.settings.Settings.6d1a27e193',
        'Choose your theme, app size and sidebar layout.'
      )}
      searchEntries={navigation.getSectionSearchEntries('appearance')}
    >
      {view.isSectionMounted('appearance') ? (
        <AppearancePane
          settings={model.settings}
          updateSettings={model.updateSettings}
          applyTheme={navigation.applyTheme}
          fontSuggestions={model.fontSuggestions}
          terminalFontSuggestions={model.terminalFontSuggestions}
          onRequestFontSuggestions={interactions.requestFontSuggestions}
          systemPrefersDark={model.systemPrefersDark}
          terminalConfigImport={model.terminalConfigImport}
          warpThemes={model.warpThemes}
          hostScope={model.settingsHostScope}
        />
      ) : null}
    </SettingsSection>
  )
}

export type ChatSettingsRenderContext = {
  model: Pick<
    SettingsRenderContext['model'],
    | 'settings'
    | 'fontSuggestions'
    | 'updateSettings'
    | 'setHasUnsavedChatPromptChanges'
    | 'sourceControlAiPromptDiscardSignal'
    | 'hasUnsavedChatPromptChanges'
    | 'showDesktopOnlySettings'
    | 'settingsHostScope'
  >
  interactions: Pick<
    SettingsRenderContext['interactions'],
    'writeSourceControlAiSettingsOrThrow' | 'requestFontSuggestions'
  >
  navigation: Pick<SettingsRenderContext['navigation'], 'getSectionSearchEntries'>
  view: Pick<SettingsRenderContext['view'], 'isSectionMounted'>
}

export function renderChatSettingsSection(context: ChatSettingsRenderContext): React.JSX.Element {
  const { model, interactions, navigation, view } = context
  return (
    <ChatSettingsSection
      settings={model.settings}
      fontSuggestions={model.fontSuggestions}
      onRequestFontSuggestions={interactions.requestFontSuggestions}
      updateSettings={model.updateSettings}
      writeSourceControlAiSettings={interactions.writeSourceControlAiSettingsOrThrow}
      onChatPromptDirtyChange={model.setHasUnsavedChatPromptChanges}
      chatPromptDiscardSignal={model.sourceControlAiPromptDiscardSignal}
      hasUnsavedChatPromptChanges={model.hasUnsavedChatPromptChanges}
      searchEntries={navigation.getSectionSearchEntries('chat')}
      showDesktopOnlySettings={model.showDesktopOnlySettings}
      hostScope={model.settingsHostScope}
      isMounted={view.isSectionMounted('chat')}
    />
  )
}

export function renderInputSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { model, navigation } = context
  return (
    <SettingsSection
      id="input"
      title={t('auto.components.settings.Settings.f1fddf7764', 'Input & editing')}
      description={t(
        'auto.components.settings.Settings.d0b7021d64',
        'Choose how to select and paste text.'
      )}
      searchEntries={navigation.getSectionSearchEntries('input')}
    >
      <InputPane settings={model.settings} updateSettings={model.updateSettings} />
    </SettingsSection>
  )
}

export function renderNotificationsSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element | null {
  const { model, navigation, view } = context
  const serverName = getSettingsHostServerName(model, t)
  return model.showDesktopOnlySettings ? (
    <SettingsSection
      id="notifications"
      title={t('auto.components.settings.Settings.9907545fa3', 'Notifications')}
      description={
        serverName === null
          ? t(
              'auto.components.settings.Settings.7210ac09c4',
              'Choose when Knotport sends desktop alerts and how they sound.'
            )
          : t(
              'components.settings.notifications.server.sectionDescription',
              'Alerts {{host}} sends for its agents and terminals.',
              { host: serverName }
            )
      }
      searchEntries={navigation.getSectionSearchEntries('notifications')}
    >
      {!view.isSectionMounted('notifications') ? null : !model.settingsHostScope.available ? (
        <SettingsHostScopeUnavailableNotice />
      ) : model.settingsHostScope.target.kind === 'environment' ? (
        <ServerNotificationsPane environmentId={model.settingsHostScope.target.environmentId} />
      ) : (
        <NotificationsPane settings={model.settings} updateSettings={model.updateSettings} />
      )}
    </SettingsSection>
  ) : null
}

export function renderMyRhythmSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element | null {
  const { model, navigation, view } = context
  return model.isWebClient ? null : (
    <SettingsSection
      id="rhythm"
      surface="open"
      title={t('settings.rhythm.title', 'My rhythm')}
      description={t(
        'settings.rhythm.description',
        'When you sleep and work, so alerts can wait for a better moment.'
      )}
      searchEntries={navigation.getSectionSearchEntries('rhythm')}
    >
      {view.isSectionMounted('rhythm') ? (
        <MyRhythmPane settings={model.settings} updateSettings={model.updateSettings} />
      ) : null}
    </SettingsSection>
  )
}

export function renderShortcutsSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { navigation, view } = context
  return (
    <SettingsSection
      id="shortcuts"
      title={t('auto.components.settings.Settings.23bf7a1ad4', 'Shortcuts')}
      description={t(
        'auto.components.settings.Settings.a737a4bb22',
        'Find and customize keyboard shortcuts.'
      )}
      searchEntries={navigation.getSectionSearchEntries('shortcuts')}
      className={view.isFocusedShortcutsPane ? 'flex min-h-0 flex-1 flex-col space-y-0' : undefined}
      bodyClassName={view.isFocusedShortcutsPane ? 'min-h-0 flex-1 overflow-hidden' : undefined}
    >
      {view.isSectionMounted('shortcuts') ? <ShortcutsPane /> : null}
    </SettingsSection>
  )
}

export function renderStatsSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { model, navigation, view } = context
  const hostTarget = model.settingsHostScope.target
  const hostName =
    hostTarget.kind === 'environment'
      ? (model.runtimeEnvironments.find(
          (environment) => environment.id === hostTarget.environmentId
        )?.name ?? hostTarget.environmentId)
      : null
  const title = t('auto.components.settings.Settings.084f34826d', 'Stats & usage')
  const description = t(
    'auto.components.settings.Settings.8acf3f22e0',
    'Review your activity and usage by provider.'
  )
  return (
    <SettingsSection
      id="stats"
      surface="open"
      title={title}
      description={description}
      // The pane's own header carries the provider tabs and the refresh.
      hideHeader={view.isSectionMounted('stats') && model.settingsHostScope.available}
      searchEntries={navigation.getSectionSearchEntries('stats')}
    >
      {!view.isSectionMounted('stats') ? null : !model.settingsHostScope.available ? (
        <SettingsHostScopeUnavailableNotice />
      ) : (
        <StatsPane
          title={title}
          description={description}
          host={{ target: hostTarget, name: hostName }}
        />
      )}
    </SettingsSection>
  )
}
