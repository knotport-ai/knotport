// Short names for a bot's agent setups: "Opus 5.5 · High", and a chain as "Claude → Codex → Gemini".
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { getAgentSessionOptionLaunchCatalog } from '../../../../shared/agent-session/options/agent-session-option-catalog'
import type { BotAgentSetup } from '../../../../shared/bots/bot-agent-setup'

/** The model and effort a setup picked, as its agent's catalog names them; none on its defaults. */
export function botSetupModelDetail(setup: BotAgentSetup): string | undefined {
  const launch = setup.launch
  if (!launch?.model && !launch?.options) {
    return undefined
  }
  const model = getAgentSessionOptionLaunchCatalog(setup.agent)?.models.find(
    (entry) => entry.id === launch.model
  )
  const level = model?.options.find(
    (option) => option.category === 'thought_level' && option.kind.type === 'select'
  )
  const levelValue = level ? launch.options?.[level.id] : undefined
  const effort =
    level?.kind.type === 'select' && levelValue
      ? (level.kind.choices.find((choice) => choice.value === levelValue)?.label ?? levelValue)
      : undefined
  return [model?.label ?? launch.model, effort].filter(Boolean).join(' · ') || undefined
}

/** The agents a turn may run on, in order: "Claude → Codex → Gemini". */
export function botChainSummary(setups: readonly Pick<BotAgentSetup, 'agent'>[]): string {
  return setups.map((setup) => getAgentLabel(setup.agent)).join(' → ')
}
