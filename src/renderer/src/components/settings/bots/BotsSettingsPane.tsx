import type { ReactNode } from 'react'
import { ArrowRight } from 'lucide-react'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useTeamSharingOffered } from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import { useAppStore } from '@/store'
import { useAppStateValue } from '@/store/retained-views/app-state-view'
import { SettingsRow, SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import { BotGroupSpeakingDefaultSelect } from '@/components/bots/BotGroupSpeakingControl'
import { BotChatAutoArchiveSelect } from '@/components/bots/BotChatAutoArchiveSelect'
import { BOT_CODE_WORK_NAME, botCodeWork } from '../../../../../shared/bots/bot-code-work'
import { normalizeBotGroupSpeaking } from '../../../../../shared/bots/bot-group-speaking'
import { normalizeBotChatAutoArchiveDays } from '../../../../../shared/bots/bot-chat-auto-archive-days'
import { isAutoSwitchProviderOnLimitEnabled } from '../../../../../shared/settings/auto-switch-provider-on-limit'
import type { SettingsHostScope } from '../host-scope/settings-host-scope'
import { matchesSettingsSearch } from '../search/settings-search'
import { SettingsGroup, SettingsGroupHeader } from '../section-layout/SettingsGroup'
import { WorkspaceCleanupSettingsPane } from '../workspace-cleanup/WorkspaceCleanupSettingsPane'
import { getWorkspaceCleanupSettingsSearchParts } from '../workspace-cleanup/workspace-cleanup-settings-search'
import { useBotSettingsComputers } from './bot-settings-computers'
import { BotComputerGroup } from './BotSettingsGroups'

/** This computer's bot settings, a cross-link to Integrations, and each computer with bots. */
export function BotsSettingsPane({
  settings,
  updateSettings,
  updateCleanupSettings,
  cleanupHostScope,
  cleanupHostPicker
}: {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
  updateCleanupSettings: (updates: Partial<GlobalSettings>) => Promise<void> | void
  cleanupHostScope: SettingsHostScope
  cleanupHostPicker?: ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const computers = useBotSettingsComputers()
  const sharingOffered = useTeamSharingOffered()
  const openSettingsTarget = useAppStore((state) => state.openSettingsTarget)
  const usesWorkers = botCodeWork(null, settings) === 'workers'
  const query = useAppStateValue((state) => state.settingsSearchQuery)
  const showCleanup = matchesSettingsSearch(query, [
    getWorkspaceCleanupSettingsSearchParts().botWorkspaces
  ])
  return (
    <div className="space-y-3">
      <SettingsGroup>
        <SettingsSwitchRow
          label={t(
            'settings.bots.autoSwitchProviderOnLimit',
            'Auto-switch provider on usage limit'
          )}
          description={t(
            'settings.bots.autoSwitchProviderOnLimitDescription',
            'Switch to another installed, signed-in provider at the usage limit.'
          )}
          checked={isAutoSwitchProviderOnLimitEnabled(settings)}
          onChange={() =>
            updateSettings({
              autoSwitchProviderOnLimit: !isAutoSwitchProviderOnLimitEnabled(settings)
            })
          }
        />
        <SettingsSwitchRow
          label={t('settings.bots.useWorkers', BOT_CODE_WORK_NAME)}
          description={t(
            'settings.bots.useWorkersDescription',
            'Bots hand longer work, such as code, web checks and research, to a separate agent, so you can keep talking to them. Each bot can change this.'
          )}
          checked={usesWorkers}
          onChange={() =>
            updateSettings({
              botCodeWork: usesWorkers ? 'self' : 'workers',
              botWorkersIntro: 'told'
            })
          }
        />
        <SettingsSwitchRow
          label={t('settings.bots.askNewHomeChat', 'Ask before a new Home Chat')}
          description={t(
            'settings.bots.askNewHomeChatDescription',
            'Confirm before New Home Chat replaces the conversation a bot carries.'
          )}
          checked={!settings.skipNewHomeChatConfirm}
          onChange={() =>
            updateSettings({ skipNewHomeChatConfirm: !settings.skipNewHomeChatConfirm })
          }
        />
        <SettingsRow
          label={t('settings.bots.autoArchive.title', 'Archive inactive chats')}
          description={t(
            'settings.bots.autoArchive.description',
            'Move side chats that stay quiet to History › Archived. Pinned, unread and busy chats stay, and any new message brings a chat back.'
          )}
          control={
            <BotChatAutoArchiveSelect
              value={normalizeBotChatAutoArchiveDays(settings.botChatAutoArchiveDays)}
              onChange={(botChatAutoArchiveDays) => updateSettings({ botChatAutoArchiveDays })}
            />
          }
        />
        <SettingsRow
          label={t('bots.speaking.settingTitle', 'Agents in conversations')}
          description={t(
            'bots.speaking.settingDescription',
            'When agents speak in a group you make. Each group and each member in it can change this.'
          )}
          control={
            <BotGroupSpeakingDefaultSelect
              value={normalizeBotGroupSpeaking(settings.botGroupSpeaking)}
              onChange={(botGroupSpeaking) => updateSettings({ botGroupSpeaking })}
            />
          }
        />
        {sharingOffered ? (
          <SettingsSwitchRow
            label={t('settings.bots.askRemoveAccess', 'Ask before removing access')}
            description={t(
              'settings.bots.askRemoveAccessDescription',
              'Confirm before someone you shared a bot with loses access.'
            )}
            checked={!settings.skipRemoveAccessConfirm}
            onChange={() =>
              updateSettings({ skipRemoveAccessConfirm: !settings.skipRemoveAccessConfirm })
            }
          />
        ) : null}
      </SettingsGroup>

      <SettingsGroup>
        <SettingsRow
          label={t('settings.bots.appConnections.title', 'App connections')}
          description={t(
            'settings.bots.appConnections.description',
            "Sign in to Google, GitHub, and Linear once on this computer, then set each bot's access in its panel. A bot's own Slack app is set up there too."
          )}
          control={
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => openSettingsTarget({ pane: 'integrations', repoId: null })}
            >
              {t('settings.bots.appConnections.openIntegrations', 'Open Connections')}
              <ArrowRight className="size-3" aria-hidden="true" />
            </Button>
          }
        />
      </SettingsGroup>

      {showCleanup ? (
        <div className="space-y-3">
          <SettingsGroupHeader
            title={t('components.settings.workspaceCleanup.automatic.title', 'Automatic cleanup')}
            action={cleanupHostPicker}
            wrapAction
          />
          <WorkspaceCleanupSettingsPane
            key={runtimeTargetEnvironmentId(cleanupHostScope.target) ?? 'local'}
            hostScope={cleanupHostScope}
            settings={settings}
            updateSettings={updateCleanupSettings}
            botRuleOnly
          />
        </div>
      ) : null}

      <div className="space-y-3">
        {computers.map((computer) => (
          <BotComputerGroup key={computer.hostId} computer={computer} />
        ))}
      </div>
    </div>
  )
}
