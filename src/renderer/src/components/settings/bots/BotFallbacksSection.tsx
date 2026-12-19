// A bot's ordered fallbacks, under its primary agent: where its chats move, in order and each on its
// own model and effort, when the primary can't answer.
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import { botAgentLabel } from '@/components/bots/bot-presentation'
import {
  addSetup,
  canAddSetup,
  moveSetup,
  removeSetup,
  replaceSetup,
  setupRowChoices
} from '@/components/bots/bot-setup-list'
import { botSetupModelDetail } from '@/components/bots/bot-setup-summary'
import { BotSetupListAddRow, BotSetupListRow } from '@/components/bots/BotSetupListRows'
import {
  SETTINGS_INSET_ROW_CLASS,
  SettingsInsetGroup,
  SettingsInsetRow
} from '@/components/bots/settings-view/BotSettingsRows'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { NewTabAgentMenuModel } from '@/components/agent/launch-menu/new-tab-agent-menu-model'
import type { Bot, BotAgent } from '../../../../../shared/bot-types'
import type { BotAgentSetup } from '../../../../../shared/bots/bot-agent-setup'
import { botFallbacks } from '../../../../../shared/bots/bot-model-chain'
import { BOT_MAX_FALLBACKS } from '../../../../../shared/bots/bot-record-schemas'
import type { BotUpdateParams } from '../../../../../shared/rpc-contract/bots-params'

type Update = (updates: BotUpdateParams['updates']) => Promise<Bot | null>

export function BotFallbacksSection({
  bot,
  model,
  choices,
  worktreeId,
  update
}: {
  bot: Bot
  /** The host's agent menu (`useBotAgentMenu`), shared with the primary picker above. */
  model: NewTabAgentMenuModel
  choices: readonly BotAgent[]
  worktreeId?: string
  update: Update
}): React.JSX.Element {
  const t = useTranslate()
  const fallbacks = botFallbacks(bot)
  // The primary is set above, so no fallback may name it.
  const reserved = [bot.agent]
  const primary = botAgentLabel(bot.agent)
  const save = (next: readonly BotAgentSetup[]): void => {
    void update({ fallbacks: next.length > 0 ? [...next] : null })
  }
  const rowClass = cn(SETTINGS_INSET_ROW_CLASS, 'py-1.5')
  return (
    <SettingsInsetGroup
      title={t('settings.bots.fallbacks.title', 'Fallbacks')}
      foot={t(
        'settings.bots.fallbacks.note',
        'If {{agent}} hits a usage limit, keeps rate limiting, needs to sign in again or can’t start, chats move down this list in order, each on its own model and effort. Agents already tried, signed out or limited are skipped. Without fallbacks, Knotport picks any ready agent with the most room left.',
        { agent: primary }
      )}
    >
      <SettingsInsetRow
        icon={
          <span className="text-foreground">
            <AgentIcon agent={bot.agent} size={14} />
          </span>
        }
        title={primary}
        detail={
          botSetupModelDetail({ agent: bot.agent, launch: bot.launch }) ??
          t('settings.bots.fallbacks.chatDefaults', 'Chat defaults')
        }
        value={t('settings.bots.fallbacks.primary', 'Primary · set above')}
      />
      {fallbacks.map((setup, index) => (
        <BotSetupListRow
          key={setup.agent}
          index={index}
          count={fallbacks.length}
          setup={setup}
          model={model}
          choices={setupRowChoices(choices, fallbacks, index, reserved)}
          worktreeId={worktreeId}
          className={rowClass}
          onChange={(next) => save(replaceSetup(fallbacks, index, next))}
          onMove={(delta) => save(moveSetup(fallbacks, index, delta))}
          onRemove={() => save(removeSetup(fallbacks, index))}
        />
      ))}
      <BotSetupListAddRow
        label={t('settings.bots.fallbacks.add', 'Add fallback')}
        count={fallbacks.length}
        max={BOT_MAX_FALLBACKS}
        disabled={!canAddSetup(fallbacks, choices, BOT_MAX_FALLBACKS, reserved)}
        className={cn(SETTINGS_INSET_ROW_CLASS, 'text-[13px]')}
        onAdd={() => save(addSetup(fallbacks, choices, BOT_MAX_FALLBACKS, reserved))}
      />
    </SettingsInsetGroup>
  )
}
