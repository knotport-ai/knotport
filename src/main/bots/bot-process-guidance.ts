// Guided agents only: verbatim intent skill cards inlined after the boundary rules every profile
// shares (bot-preamble.ts), plus the compact first-run script. Frontier-native agents load cards
// on demand.
import {
  BUNDLED_SKILL_GUIDES,
  type BundledSkillGuideCard
} from '../../cli/skills/bundled-skill-guides'
import type { BotCodeWork } from '../../shared/bots/bot-code-work'
import { BOT_KNOTPORT_CLI } from './bot-knotport-cli'

export const GUIDED_INLINE_CARD_REFS = [
  { topic: 'knotport-orchestration', card: 'start-a-worker' },
  { topic: 'knotport-cli', card: 'deliver-to-owner' }
] as const

function requireBundledCard(topic: string, cardName: string): BundledSkillGuideCard {
  const guide = BUNDLED_SKILL_GUIDES.find((entry) => entry.name === topic)
  const card = guide?.cards.find((entry) => entry.name === cardName)
  if (!card) {
    throw new Error(`Missing bundled skill card ${topic}/${cardName}`)
  }
  return card
}

/** Verbatim skill cards inlined for guided agents from the single bundled source of truth. */
export const GUIDED_INLINE_CARDS: readonly BundledSkillGuideCard[] = GUIDED_INLINE_CARD_REFS.map(
  ({ topic, card }) => requireBundledCard(topic, card)
)

/** Guided agents inline the core delegation and owner-delivery cards verbatim; one that does its own
 *  work has no use for the first until its owner asks for a worker. */
export const BOT_PROCESS_GUIDANCE = (codeWork: BotCodeWork = 'workers'): string[] =>
  GUIDED_INLINE_CARDS.filter(
    (card) => codeWork === 'workers' || card.name !== 'start-a-worker'
  ).map((card) => card.markdown.trim())

// Until the owner's first turn in a new bot's Chat is handled: greet and ask, then one small real
// result. Sent with each turn rather than at launch, so it stops the moment first run ends.
const FIRST_RUN_RULES = [
  '- When Knotport tells you that you were just created, greet your owner briefly in their language and ask what to start on without running commands.',
  "- When Knotport's first message hands you a bot import or a workspace hand-over, follow that setup instead of greeting.",
  '- When your owner sends a task, start the work they asked for in their language: ask one focused question if where to look is unclear, otherwise do one small real piece and show the result; anything longer follows your Rules on workers.',
  `- Offer only what the work needs, one at a time (\`${BOT_KNOTPORT_CLI} bot connectors --offer <service>\` when a needed connector is missing, or a one-line offer for recurring work or named workspaces).`,
  '- Keep talking about the first task in this chat. If your owner asks for a lasting change to your role, draft it for them to review and save in Bot settings → Soul while preserving existing instructions.',
  '- Do not give a tour or ask how to check in; explain features when they come up.'
]

/** What a new bot's Chat turn carries while first run lasts, for a guided agent. */
export const BOT_FIRST_RUN_RULES = [
  "[Knotport: you are in your first run until your owner's first message here is handled. These rules are for this turn; once first run ends Knotport stops sending them, and they no longer apply.]",
  `## First run\n\n${FIRST_RUN_RULES.join('\n')}`
].join('\n\n')
