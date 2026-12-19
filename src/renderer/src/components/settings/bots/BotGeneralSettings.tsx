// A bot's general settings, one subpage each: its agent and model, and its permissions.
import { Check } from 'lucide-react'
import { useBotAgentMenu } from '@/components/bots/use-bot-agent-choices'
import { BotAgentLaunchPicker, type BotAgentSetup } from '@/components/bots/BotAgentLaunchPicker'
import { useKnotportCloudSignedOut } from '@/components/bots/knotport-cloud-signed-out'
import { DEFAULT_OPENAI_DOTS_MODEL } from '@/components/bots/openai-dots-draft'
import { BotOpenAiDotsSettingsPage } from '@/components/bots/settings-view/BotOpenAiDotsSettingsPage'
import {
  NATIVE_CHAT_PERMISSION_MODE_ICONS,
  nativeChatPermissionModeDescription,
  nativeChatPermissionModeLabel
} from '@/components/native-chat/session/options/controls/native-chat-permission-mode-labels'
import {
  SettingsInsetGroup,
  SettingsInsetRow
} from '@/components/bots/settings-view/BotSettingsRows'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import {
  AGENT_CHAT_PERMISSION_MODES,
  newChatPermissionModeForSettings,
  type AgentChatPermissionMode
} from '../../../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import {
  agentChatPermissionModes,
  chatAsksNoApprovals,
  savedChatPermissionMode
} from '../../../../../shared/agent-launch/permissions/agent-chat-permission-support'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotUpdateParams } from '../../../../../shared/rpc-contract/bots-params'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { BotFallbacksSection } from './BotFallbacksSection'
import { useBotSettingsModel } from './use-bot-settings-model'

type Update = (updates: BotUpdateParams['updates']) => Promise<Bot | null>

/** Agent and model: applying a selection updates the bot default and switches its active chat in place. */
export function BotAgentSettings({ bot, update }: { bot: Bot; update: Update }): React.JSX.Element {
  const t = useTranslate()
  const menu = useBotAgentMenu(bot.hostId, true, bot.agent)
  const worktreeId = folderWorkspaceKey(bot.folderWorkspaceId)
  const defaultModelHint = useBotSettingsModel(bot, worktreeId)
  const signedInToCloud = !useKnotportCloudSignedOut(bot.hostId)
  // The permission has its own subpage; the picker sets the agent and what it runs on.
  const setAgentSetup = async ({ agent, launch }: BotAgentSetup): Promise<void> => {
    const sameAgent = agent === bot.agent
    if (sameAgent && JSON.stringify(launch) === JSON.stringify(bot.launch)) {
      return
    }
    const defaultRemoteBot =
      agent === 'openai-dots' && !bot.remoteBot
        ? {
            provider: 'openai-dots' as const,
            model: DEFAULT_OPENAI_DOTS_MODEL,
            attachKnotportMcp: signedInToCloud
          }
        : undefined
    await update(
      sameAgent
        ? { launch: launch ?? null }
        : {
            agent,
            launch: launch ?? null,
            ...(defaultRemoteBot ? { remoteBot: defaultRemoteBot } : {})
          }
    )
  }
  return (
    <>
      <SettingsInsetGroup>
        <div className="flex flex-col gap-2 px-3 py-2.5 in-[.settings-view-shell]:px-0">
          <div className="min-w-0 text-[13px]">
            <div className="font-medium leading-[18px]">{t('settings.bots.agent', 'Agent')}</div>
            <p className="text-xs leading-4 text-muted-foreground">
              {t(
                'settings.bots.agentModelHomeDescription',
                'Default for chats with this bot and its automations. You can also switch models inside any chat.'
              )}
            </p>
          </div>
          <BotAgentLaunchPicker
            model={menu.model}
            choices={menu.choices}
            value={{ agent: bot.agent, launch: bot.launch, permissionMode: bot.permissionMode }}
            worktreeId={worktreeId}
            defaultModelHint={defaultModelHint}
            withPermission={false}
            onChange={(setup) => void setAgentSetup(setup)}
          />
        </div>
      </SettingsInsetGroup>
      <BotFallbacksSection
        bot={bot}
        model={menu.model}
        choices={menu.choices}
        worktreeId={worktreeId}
        update={update}
      />
      {bot.agent === 'openai-dots' ? <BotOpenAiDotsSettingsPage bot={bot} update={update} /> : null}
    </>
  )
}

/** The bot's starting permission for new sessions; "Same as chats" follows the chat setting. */
export function BotPermissionSettings({
  bot,
  update
}: {
  bot: Bot
  update: Update
}): React.JSX.Element {
  const t = useTranslate()
  const inheritedChatMode = useAppStore((state) =>
    newChatPermissionModeForSettings(bot.agent, state.settings)
  )
  const inheritedModeLabel =
    inheritedChatMode && inheritedChatMode !== 'own'
      ? nativeChatPermissionModeLabel(inheritedChatMode, t)
      : null
  const support = agentChatPermissionModes(bot.agent)
  const asksNoApprovals = chatAsksNoApprovals(bot.agent)
  const saved =
    support && bot.permissionMode
      ? savedChatPermissionMode(support, bot.permissionMode)
      : bot.permissionMode
  // An agent that asks no approvals only ever runs with full access.
  const current: AgentChatPermissionMode | null = asksNoApprovals ? 'full-access' : (saved ?? null)
  const modes: readonly AgentChatPermissionMode[] = asksNoApprovals
    ? ['full-access']
    : (support?.modes ?? AGENT_CHAT_PERMISSION_MODES)
  const picked = (on: boolean): React.ReactNode =>
    on ? <Check aria-hidden className="size-4 text-foreground" /> : null
  const choice = (
    key: string,
    on: boolean,
    row: Omit<React.ComponentProps<typeof SettingsInsetRow>, 'end' | 'onOpen'>,
    select: () => void
  ): React.JSX.Element => (
    <button
      key={key}
      type="button"
      role="radio"
      aria-checked={on}
      data-inset-row=""
      data-row-icon={row.icon ? '' : undefined}
      disabled={asksNoApprovals}
      onClick={select}
      className="block w-full text-left outline-none transition-colors hover:bg-accent/60 focus-visible:bg-accent/60 disabled:pointer-events-none"
    >
      <SettingsInsetRow {...row} wrapDetail end={picked(on)} />
    </button>
  )
  return (
    <div role="radiogroup" aria-label={t('settings.bots.permissions', 'Permissions')}>
      <SettingsInsetGroup
        foot={
          asksNoApprovals
            ? undefined
            : t(
                'settings.bots.permissionsDescription',
                'The starting permission for new sessions. Anything beyond it asks in the session.',
                { name: bot.name }
              )
        }
      >
        {asksNoApprovals
          ? null
          : choice(
              'inherit',
              current === null,
              {
                title: t('settings.bots.permissionSameAsChats', 'Same as chats'),
                detail: inheritedModeLabel
                  ? t(
                      'settings.bots.permissionSameAsChatsResolvedDescription',
                      'Starts like any new chat (currently {{mode}}).',
                      { mode: inheritedModeLabel }
                    )
                  : t(
                      'settings.bots.permissionSameAsChatsDescription',
                      'Starts like any new chat, from your chat permission setting.'
                    )
              },
              () => void update({ permissionMode: null })
            )}
        {modes.map((mode) => {
          const Icon = NATIVE_CHAT_PERMISSION_MODE_ICONS[mode]
          return choice(
            mode,
            current === mode,
            {
              icon: <Icon />,
              title: nativeChatPermissionModeLabel(mode, t),
              detail: nativeChatPermissionModeDescription(mode, bot.agent, t)
            },
            () => void update({ permissionMode: mode })
          )
        })}
      </SettingsInsetGroup>
    </div>
  )
}
