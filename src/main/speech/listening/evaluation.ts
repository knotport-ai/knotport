import { BUNDLED_SKILL_SOURCES } from '../../skills/bundled-skill-install/bundled-skill-sources'
import { untrustedContent } from '../../../shared/quoted-text-fence'
import type { ListeningContext } from '../../../shared/speech/listening'
import type { ListeningBotContext } from './bot-context'

const skill = BUNDLED_SKILL_SOURCES.find(({ name }) => name === 'listening-copilot')

// Search only the native, bounded topic snapshot. Speech cannot select a filesystem path.
function relevantNotes({ topics }: ListeningBotContext, context: ListeningContext): string[] {
  const query = [...context.transcript, ...context.userMessages]
    .map(({ text }) => text)
    .join(' ')
    .toLowerCase()
  const words = new Intl.Segmenter(undefined, { granularity: 'word' })
  const terms = new Set<string>()
  for (const { segment, isWordLike } of words.segment(query)) {
    if (isWordLike && (segment.length >= 4 || /\p{Script=Han}{2}/u.test(segment))) {
      terms.add(segment)
    }
  }
  const hits: { score: number; excerpt: string }[] = []
  for (const [name, { text }] of topics) {
    if (!text) {
      continue
    }
    const title = name.slice(0, -3).toLowerCase().replaceAll('-', ' ')
    const lower = text.toLowerCase()
    const named = title.length > 1 && query.includes(title)
    const matches = [...terms].filter((term) => lower.includes(term))
    // One common word in the body is too little evidence to share a private note.
    if (!named && matches.length < 2) {
      continue
    }
    const at = named ? 0 : lower.indexOf(matches[0]!)
    hits.push({
      score: named ? Number.MAX_SAFE_INTEGER : matches.length,
      excerpt: `memory/${name}\n${text.slice(Math.max(0, at - 120), at + 240)}`
    })
  }
  return hits
    .sort((a, b) => b.score - a.score)
    .slice(0, 2)
    .map(({ excerpt }) => excerpt)
}

export function listeningPrompt(host: ListeningBotContext, context: ListeningContext): string {
  if (!skill) {
    throw new Error('Listening skill unavailable')
  }
  return [
    untrustedContent(
      'Current host Bot',
      [(host.brief ?? host.snapshot).slice(0, 1750), ...relevantNotes(host, context)].join('\n\n')
    ),
    skill.text,
    JSON.stringify(context, (key, value) =>
      key === 'queueMs' || key === 'evidence' ? undefined : value
    )
  ].join('\n')
}
