import type { CommandHandler } from '../dispatch/dispatch'
import { writeStdoutLine } from '../output/stdout-line'
import { loadCanonicalGuides } from './bundled-skill-guide-table'
import { SKILL_GUIDE_GET_HANDLER } from './skill-guide-get'
import { createSkillMutationHandler } from './bundled-skill-install-command'

export const SKILL_HANDLERS: Record<string, CommandHandler> = {
  'skills list': async ({ json }) => {
    // Canonical sorting keeps output stable across generated-registry changes.
    const topics = (await loadCanonicalGuides()).map((guide) => ({
      name: guide.name,
      description: guide.description.replace(/\s+/g, ' ').trim(),
      cards: guide.cards.map((card) => ({
        name: card.name,
        summary: card.summary,
        bytes: card.bytes
      }))
    }))
    writeStdoutLine(
      json
        ? JSON.stringify({ topics }, null, 2)
        : [
            ...topics.flatMap((topic) => [
              `${topic.name}: ${topic.description}`,
              ...topic.cards.map((card) => `  card ${card.name} (${card.bytes} B): ${card.summary}`)
            ]),
            'Fetch a card: knotport skills get <topic> --card <name>'
          ].join('\n')
    )
  },
  ...SKILL_GUIDE_GET_HANDLER,
  'skills install': createSkillMutationHandler('install'),
  'skills update': createSkillMutationHandler('update')
}
