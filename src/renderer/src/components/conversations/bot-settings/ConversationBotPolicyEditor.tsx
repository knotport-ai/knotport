// The editor under one bot's row in a chat's Bots tab: which model the bot answers on in this chat,
// and a way to its own fallbacks. Kept only on the bot's computer; nobody else in the chat sees it.
import { WeightStableLabel } from '@/components/ui/weight-stable-label'
import { useId } from 'react'
import { ChevronRight, Lock, TriangleAlert } from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { cn } from '@/lib/class-names'
import { BotAgentLaunchPicker } from '../../bots/BotAgentLaunchPicker'
import { openBotSettingsPage } from '../../bots/bot-settings-open'
import { listedSetup } from '../../bots/bot-setup-list'
import { useBotAgentMenu } from '../../bots/use-bot-agent-choices'
import { useBotHostLabel } from '../../bots/use-bot-host-label'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotConversationModelPolicy } from '../../../../../shared/bots/bot-model-chain'
import { getLocalExecutionHostLabel } from '../../../../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { ConversationBotAllowedList } from './ConversationBotAllowedList'
import {
  CONVERSATION_BOT_POLICY_MODES,
  fallbackChainSummary,
  policyForMode,
  type ConversationBotPolicyMode
} from './conversation-bot-policy-model'
import type { ConversationBotPolicy } from './use-conversation-bot-policy'

/** Who else is in the chat: the person in a DM, or a group's members. */
export type ConversationBotAudience = { kind: 'direct'; peerName: string } | { kind: 'group' }

export function ConversationBotPolicyEditor({
  id,
  bot,
  state,
  audience
}: {
  id: string
  bot: Bot
  state: ConversationBotPolicy
  audience: ConversationBotAudience
}): React.JSX.Element {
  const t = useTranslate()
  const menu = useBotAgentMenu(bot.hostId, true, bot.agent)
  const worktreeId = folderWorkspaceKey(bot.folderWorkspaceId)
  const { policy, status } = state
  const ready = status === 'ready'
  const muted = 'text-xs leading-4 text-muted-foreground'
  return (
    <div
      id={id}
      data-conversation-bot-editor={bot.id}
      // A settings card: its pickers take Settings' recessed, borderless field rather than an outline.
      data-settings-group-card=""
      className="flex min-w-0 flex-col gap-2.5 pt-2.5 pb-0.5"
    >
      <ModeSegments
        value={policy.mode}
        disabled={!ready}
        onChange={(mode) => state.save(policyForMode(mode, policy, bot))}
      />
      {status === 'unavailable' ? (
        <p className={muted}>
          {t(
            'conversations.botSettings.unavailable',
            'Can’t read {{bot}}’s model here right now. Its computer may be offline.',
            { bot: bot.name }
          )}
        </p>
      ) : null}
      {ready && policy.mode === 'inherit' ? (
        <p className={muted}>
          {t(
            'conversations.botSettings.inheritHint',
            'Replies here use {{bot}}’s own model and fallbacks.',
            { bot: bot.name }
          )}
        </p>
      ) : null}
      {policy.mode === 'pin' ? (
        <PinnedSetup
          policy={policy}
          model={menu.model}
          choices={menu.choices}
          worktreeId={worktreeId}
          disabled={!ready}
          onChange={state.save}
        />
      ) : null}
      {policy.mode === 'allow' ? (
        <ConversationBotAllowedList
          setups={policy.setups}
          model={menu.model}
          choices={menu.choices}
          worktreeId={worktreeId}
          disabled={!ready}
          onChange={(setups) => state.save({ mode: 'allow', setups })}
        />
      ) : null}
      {ready && policy.mode !== 'inherit' && !state.answersOthers ? (
        <p
          data-conversation-bot-confined=""
          className="flex gap-1.5 rounded-md bg-status-warning-background px-2 py-1.5 text-xs leading-4 text-status-warning-text"
        >
          <TriangleAlert aria-hidden className="mt-px size-3 shrink-0" />
          <span>
            {audience.kind === 'direct'
              ? t(
                  'conversations.botSettings.confinedDirect',
                  '{{name}}’s mentions won’t be answered with this choice: requests from others only run on models that can be kept sandboxed.',
                  { name: audience.peerName }
                )
              : t(
                  'conversations.botSettings.confinedGroup',
                  'Other members’ mentions won’t be answered with this choice: requests from others only run on models that can be kept sandboxed.'
                )}
          </span>
        </p>
      ) : null}
      {policy.mode !== 'allow' ? (
        // The allowed list replaces the bot's own chain in this chat, so its fallbacks don't apply.
        <button
          type="button"
          data-conversation-bot-fallbacks=""
          onClick={() => openBotSettingsPage(bot.id, 'agent')}
          className="-mx-1 flex min-w-0 items-center gap-1.5 self-start rounded-md px-1 py-0.5 text-xs outline-none transition-colors hover:bg-accent/60 focus-visible:bg-accent/60"
        >
          <span className="inline-flex shrink-0 items-center font-medium text-foreground">
            {t('conversations.botSettings.fallbacks', 'Fallbacks')}
            <ChevronRight aria-hidden className="size-3" />
          </span>
          <span className="min-w-0 truncate text-muted-foreground">
            {fallbackChainSummary(bot, t)}
          </span>
        </button>
      ) : null}
      {state.failed ? (
        <p role="alert" className="text-xs text-destructive">
          {t(
            'conversations.botSettings.saveFailed',
            'Couldn’t save the model for {{bot}}. Try again.',
            { bot: bot.name }
          )}
        </p>
      ) : null}
      <PrivacyNote bot={bot} audience={audience} />
    </div>
  )
}

function ModeSegments({
  value,
  disabled,
  onChange
}: {
  value: ConversationBotPolicyMode
  disabled: boolean
  onChange: (mode: ConversationBotPolicyMode) => void
}): React.JSX.Element {
  const t = useTranslate()
  const labels: Record<ConversationBotPolicyMode, string> = {
    inherit: t('conversations.botSettings.modeInherit', 'Bot default'),
    pin: t('conversations.botSettings.modePin', 'Pin to model'),
    allow: t('conversations.botSettings.modeAllow', 'Allowed models')
  }
  return (
    <div
      role="radiogroup"
      aria-label={t('conversations.botSettings.modeLabel', 'Model in this chat')}
      className="grid w-full grid-cols-3 gap-0.5 rounded-lg bg-foreground/[0.06] p-0.5"
    >
      {CONVERSATION_BOT_POLICY_MODES.map((mode) => (
        <button
          key={mode}
          type="button"
          role="radio"
          aria-checked={value === mode}
          disabled={disabled}
          onClick={() => value !== mode && onChange(mode)}
          className={cn(
            'h-6 min-w-0 truncate rounded-md px-1 text-xs outline-none transition-colors focus-visible:bg-accent disabled:opacity-60',
            value === mode
              ? 'bg-background font-medium text-foreground shadow-xs dark:bg-foreground/[0.16] dark:shadow-none'
              : 'text-muted-foreground enabled:hover:text-foreground'
          )}
        >
          <WeightStableLabel weight={500} truncate className="max-w-full">
            {labels[mode]}
          </WeightStableLabel>
        </button>
      ))}
    </div>
  )
}

function PinnedSetup({
  policy,
  model,
  choices,
  worktreeId,
  disabled,
  onChange
}: {
  policy: Extract<BotConversationModelPolicy, { mode: 'pin' }>
  model: ReturnType<typeof useBotAgentMenu>['model']
  choices: ReturnType<typeof useBotAgentMenu>['choices']
  worktreeId?: string
  disabled: boolean
  onChange: (policy: BotConversationModelPolicy) => void
}): React.JSX.Element {
  const t = useTranslate()
  const switchId = useId()
  const detailId = useId()
  const agent = getAgentLabel(policy.setup.agent)
  const moves = policy.allowFallback === true
  return (
    <>
      <BotAgentLaunchPicker
        model={model}
        choices={choices}
        value={policy.setup}
        worktreeId={worktreeId}
        withPermission={false}
        showChatDefaultHint={false}
        showDefaultsLink={false}
        disabled={disabled}
        onChange={(next) => onChange({ ...policy, setup: listedSetup(next) })}
      />
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="min-w-0 flex-1">
          <label htmlFor={switchId} className="block text-sm leading-[17px] text-foreground">
            {t(
              'conversations.botSettings.useFallbacks',
              'Use fallbacks if {{agent}} can’t answer',
              {
                agent
              }
            )}
          </label>
          <span id={detailId} className="block text-xs leading-4 text-muted-foreground">
            {moves
              ? t(
                  'conversations.botSettings.useFallbacksOn',
                  'On: replies move down this bot’s fallbacks.'
                )
              : t(
                  'conversations.botSettings.useFallbacksOff',
                  'Off: replies here wait for {{agent}}.',
                  {
                    agent
                  }
                )}
          </span>
        </span>
        <Switch
          id={switchId}
          checked={moves}
          aria-describedby={detailId}
          disabled={disabled}
          onCheckedChange={(allowFallback) => onChange({ ...policy, allowFallback })}
        />
      </div>
    </>
  )
}

/** Where the choice is kept, and that the others in the chat never see it. */
function PrivacyNote({
  bot,
  audience
}: {
  bot: Bot
  audience: ConversationBotAudience
}): React.JSX.Element {
  const t = useTranslate()
  const server = useBotHostLabel(bot.hostId)
  const where = server
    ? t('conversations.botSettings.keptOn', 'Kept on {{computer}}', { computer: server })
    : getLocalExecutionHostLabel() === 'Local Mac'
      ? t('conversations.botSettings.localMac', 'Local to this Mac')
      : t('conversations.botSettings.localComputer', 'Local to this computer')
  const who =
    audience.kind === 'direct'
      ? t('conversations.botSettings.hiddenFromPerson', 'Not visible to {{name}}', {
          name: audience.peerName
        })
      : t('conversations.botSettings.hiddenFromMembers', 'Not visible to other members')
  return (
    <p className="flex min-w-0 items-center gap-1.5 text-xs leading-4 text-muted-foreground">
      <Lock aria-hidden className="size-3 shrink-0" />
      <span className="min-w-0 truncate">{`${where} · ${who}`}</span>
    </p>
  )
}
