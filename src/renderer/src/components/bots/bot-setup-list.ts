// An ordered list of agent setups, as a bot's Fallbacks and a chat's Allowed models keep them: each
// agent once, in the owner's order, each with its own model and effort.
import type { BotAgent } from '../../../../shared/bot-types'
import type { BotAgentSetup } from '../../../../shared/bots/bot-agent-setup'

/** The agent and launch a list keeps from a picked setup; the bot's permission stays its own. */
export function listedSetup(setup: {
  agent: BotAgent
  launch?: BotAgentSetup['launch']
}): BotAgentSetup {
  return setup.launch ? { agent: setup.agent, launch: setup.launch } : { agent: setup.agent }
}

/** The agents row `index` may switch to: its own, and any that no other row or `reserved` holds. */
export function setupRowChoices(
  choices: readonly BotAgent[],
  setups: readonly BotAgentSetup[],
  index: number,
  reserved: readonly BotAgent[] = []
): BotAgent[] {
  const taken = new Set<string>([
    ...reserved,
    ...setups.filter((_, at) => at !== index).map((setup) => setup.agent)
  ])
  return choices.filter((agent) => !taken.has(agent))
}

/** Whether another row fits: under `max`, with an agent left to put on it. */
export function canAddSetup(
  setups: readonly BotAgentSetup[],
  choices: readonly BotAgent[],
  max: number,
  reserved: readonly BotAgent[] = []
): boolean {
  return setups.length < max && setupRowChoices(choices, setups, -1, reserved).length > 0
}

/** The list with the first free agent added last, on its own defaults; unchanged when none fits. */
export function addSetup(
  setups: readonly BotAgentSetup[],
  choices: readonly BotAgent[],
  max: number,
  reserved: readonly BotAgent[] = []
): BotAgentSetup[] {
  const free = setups.length < max ? setupRowChoices(choices, setups, -1, reserved)[0] : undefined
  return free ? [...setups, { agent: free }] : [...setups]
}

/** Row `index` one place up (-1) or down (1); unchanged at either end. */
export function moveSetup(
  setups: readonly BotAgentSetup[],
  index: number,
  delta: -1 | 1
): BotAgentSetup[] {
  const target = index + delta
  const next = [...setups]
  if (index < 0 || index >= next.length || target < 0 || target >= next.length) {
    return next
  }
  ;[next[index], next[target]] = [next[target], next[index]]
  return next
}

export function removeSetup(setups: readonly BotAgentSetup[], index: number): BotAgentSetup[] {
  return setups.filter((_, at) => at !== index)
}

/** Row `index` on `setup`; another row on the same agent gives way, so each agent stays once. */
export function replaceSetup(
  setups: readonly BotAgentSetup[],
  index: number,
  setup: BotAgentSetup
): BotAgentSetup[] {
  return setups
    .map((entry, at) => (at === index ? listedSetup(setup) : entry))
    .filter((entry, at) => at === index || entry.agent !== setup.agent)
}
