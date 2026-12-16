import { ChevronDown } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import {
  getUsageOwnerHostScope,
  useOwnerUsageRateLimits
} from '@/components/status-bar/usage/use-owner-usage-rate-limits'
import { useResetCountdownClock } from '@/components/status-bar/usage/useResetCountdownClock'
import { limitDeadlines } from '@/components/status-bar/usage/usage-limit-status'
import { isBotAgent, type BotAgent } from '../../../../../shared/bot-types'
import {
  botProviderDisplayName,
  rateLimitsForBotAgent,
  selectHealthyFallbackProvider
} from '../../../../../shared/bots/provider-failover'
import { useNativeChatKnotportStopView } from '../messages/notices/native-chat-knotport-stop-context'
import { useHarnessSwitcherObservedEntries } from '../session/options/controls/NativeChatHarnessSwitcherPopover'
import type { UsageLimitRetry } from './use-usage-limit-retry'

export function NativeChatUsageLimitRetry({ turnItemId }: { turnItemId: string }) {
  const { usageLimitRetry } = useNativeChatKnotportStopView()
  return usageLimitRetry?.turnItemId === turnItemId ? (
    <RetryActions request={usageLimitRetry} />
  ) : null
}

const control =
  'inline-flex h-6 items-center gap-1.5 rounded-md px-1.5 text-xs font-medium text-chat-foreground hover:bg-accent hover:text-chat-foreground-strong focus-visible:ring-2 focus-visible:ring-ring'

function RetryActions({ request }: { request: UsageLimitRetry }) {
  const t = useTranslate()
  const { harness, source, options, retry } = request
  const { entries } = useHarnessSwitcherObservedEntries(harness, null, false)
  const { rateLimits, remoteOwner } = useOwnerUsageRateLimits(useAppStore((s) => s.rateLimits))
  const active = harness.activeAgent
  const ready = [
    active,
    ...entries
      .filter((entry) => entry.surfaces.includes('chat') && !entry.catalog.unavailable)
      .map((entry) => entry.agent)
  ].filter(isBotAgent)
  const now = useResetCountdownClock(
    ready.flatMap((agent) => {
      const reading = rateLimitsForBotAgent(agent, rateLimits)
      return [rateLimits.liveLimits?.[agent]?.until, ...(reading ? limitDeadlines(reading) : [])]
    })
  )
  const candidates = ready.filter((agent) =>
    selectHealthyFallbackProvider({
      currentAgent: source,
      readyAgents: [agent],
      rateLimits,
      forceSwitch: true,
      now
    })
  )
  const best =
    candidates.find((agent) => agent === active) ??
    selectHealthyFallbackProvider({
      currentAgent: source,
      readyAgents: candidates,
      rateLimits,
      forceSwitch: true,
      now
    })?.agent
  if (!best) {
    const hostScope = getUsageOwnerHostScope(remoteOwner)
    return hostScope ? (
      <button
        type="button"
        className={control}
        onClick={() => {
          const state = useAppStore.getState()
          state.openSettingsTarget({ pane: 'stats', repoId: null, hostScope })
          state.openSettingsPage()
        }}
      >
        {t('statusBar.limit.view', 'View usage')}
      </button>
    ) : null
  }
  const modelOption = options.find((item) => item.category === 'model' || item.id === 'model')
  const selected = modelOption?.kind
  const selectedLabel =
    selected?.type === 'select'
      ? selected.choices.find((choice) => choice.value === selected.currentValue)?.label
      : undefined
  const label = (best === active && selectedLabel) || botProviderDisplayName(best)
  const choices = candidates.flatMap<{ agent: BotAgent; model?: string; label: string }>(
    (agent) => {
      const catalog = entries.find((entry) => entry.agent === agent)?.catalog
      const provider = botProviderDisplayName(agent)
      if (
        agent === active &&
        modelOption?.settable &&
        selected?.type === 'select' &&
        selected.choices.length
      ) {
        return selected.choices
          .filter((choice) => !choice.hidden)
          .map((choice) => ({ agent, model: choice.value, label: `${provider} · ${choice.label}` }))
      }
      if (catalog && 'models' in catalog && catalog.models.length) {
        return catalog.models.map((model) => ({
          agent,
          model: model.id,
          label: `${provider} · ${model.label}`
        }))
      }
      return [{ agent, model: undefined, label: agent === active ? label : provider }]
    }
  )
  return (
    <span className="inline-flex items-center">
      <button type="button" className={control} onClick={() => void retry({ agent: best })}>
        <AgentIcon agent={best} size={14} />
        {t('statusBar.limit.retry', 'Retry with {{agent}}', { agent: label })}
      </button>
      {choices.length > 1 ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className={control}
              aria-label={t('statusBar.limit.retryMenu', 'Choose a model and retry')}
            >
              <ChevronDown className="size-3.5" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {choices.map(({ agent, model, label }) => (
              <DropdownMenuItem
                key={`${agent}:${model ?? ''}`}
                onSelect={() => void retry({ agent, model })}
              >
                <AgentIcon agent={agent} size={14} />
                {label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </span>
  )
}
