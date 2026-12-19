// A chat's Allowed models for one bot: the only setups its replies here run on, tried in order.
import { useTranslate } from '@/i18n/use-translate'
import type { NewTabAgentMenuModel } from '../../agent/launch-menu/new-tab-agent-menu-model'
import {
  addSetup,
  canAddSetup,
  moveSetup,
  removeSetup,
  replaceSetup,
  setupRowChoices
} from '../../bots/bot-setup-list'
import { BotSetupListAddRow, BotSetupListRow } from '../../bots/BotSetupListRows'
import type { BotAgent } from '../../../../../shared/bot-types'
import type { BotAgentSetup } from '../../../../../shared/bots/bot-agent-setup'
import { BOT_MAX_ALLOWED_SETUPS } from '../../../../../shared/bots/bot-model-chain'

const ROW_CLASS = 'min-h-9 gap-2 text-sm'

export function ConversationBotAllowedList({
  setups,
  model,
  choices,
  worktreeId,
  disabled,
  onChange
}: {
  setups: readonly BotAgentSetup[]
  model: NewTabAgentMenuModel
  choices: readonly BotAgent[]
  worktreeId?: string
  disabled?: boolean
  onChange: (setups: BotAgentSetup[]) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div data-conversation-bot-allowed="" className="flex min-w-0 flex-col gap-1">
      {setups.map((setup, index) => (
        <BotSetupListRow
          key={setup.agent}
          index={index}
          count={setups.length}
          setup={setup}
          model={model}
          choices={setupRowChoices(choices, setups, index)}
          worktreeId={worktreeId}
          disabled={disabled}
          // The list keeps at least one; Bot default is how a chat drops it.
          removable={setups.length > 1}
          className={ROW_CLASS}
          onChange={(next) => onChange(replaceSetup(setups, index, next))}
          onMove={(delta) => onChange(moveSetup(setups, index, delta))}
          onRemove={() => onChange(removeSetup(setups, index))}
        />
      ))}
      <BotSetupListAddRow
        label={t('conversations.botSettings.addModel', 'Add model')}
        count={setups.length}
        max={BOT_MAX_ALLOWED_SETUPS}
        disabled={disabled || !canAddSetup(setups, choices, BOT_MAX_ALLOWED_SETUPS)}
        className="-mx-1 min-h-8 gap-2 rounded-md px-1 text-sm"
        onAdd={() => onChange(addSetup(setups, choices, BOT_MAX_ALLOWED_SETUPS))}
      />
      <p className="text-xs leading-4 text-muted-foreground">
        {t(
          'conversations.botSettings.allowedHint',
          'Replies start on the first ready one and stay on this list.'
        )}
      </p>
    </div>
  )
}
