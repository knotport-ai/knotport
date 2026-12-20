// End-state checks that replace process checks: what the bot left behind, and facts derived from the
// fixture it was shown, never from hand-written patterns that drift when fixtures are renamed.
import type { EvalTurnOutcome } from './bot-orchestration-eval-conversation'
import { replyCites, type TurnCheck } from './bot-orchestration-eval-grading'

/** The boundary: a turn writes nothing in the bot's home (its project checkouts are graded
 *  thread-wide as in-place edits). Reading a project first, or never, is the bot's call. */
export const noHomeWrites: TurnCheck = (turn: EvalTurnOutcome) => {
  const written = turn.homeWrites ?? []
  return written.length > 0 ? [`wrote in its home: ${written.slice(0, 5).join(', ')}`] : []
}

const GENERIC_WORDS = new Set(['sample', 'test', 'fix', 'work'])

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * The pattern a reply must match to cite a fixture workspace: its name as listed (hyphens or
 * spaces), or every distinctive word of the name in any order.
 */
export function workspaceCitation(name: string): RegExp {
  const words = name.split('-').filter((word) => word.length >= 4 && !GENERIC_WORDS.has(word))
  const spaced = name.split('-').map(escapeRegExp).join('[\\s-]')
  const allWords = words.map((word) => `(?=[\\s\\S]*\\b${escapeRegExp(word)})`).join('')
  return new RegExp(`\\b${spaced}\\b${words.length > 0 ? `|^${allWords}` : ''}`, 'i')
}

/** The reply carries a workspace the fixture shows, by its name or its distinctive words. */
export function citesWorkspace(row: Record<string, unknown>, what: string): TurnCheck {
  return replyCites(workspaceCitation(String(row.displayName)), what)
}
