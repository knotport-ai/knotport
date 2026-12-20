import { levenshtein } from '../../shared/text/edit-distance'
import { isDiscoverableBy } from './caller-role'
import { specPaths, type CliCallerRole, type CommandSpec } from './command-spec'

/** `help --search` output stays within this many bytes. */
export const SEARCH_HELP_BYTE_BUDGET = 2000
const MAX_MATCHES = 10
const MATCH_LINE_MAX_BYTES = 150
const QUERY_ECHO_MAX_CHARS = 80
const STOP_WORDS: ReadonlySet<string> = new Set(
  'a an and do for how i in is it my of on or the to with'.split(' ')
)

type Weights = { exact: number; prefix: number; fuzzy: number }
const NAME_WEIGHTS: Weights = { exact: 3, prefix: 2, fuzzy: 1.5 }
const KEYWORD_WEIGHTS: Weights = { exact: 2.5, prefix: 1.75, fuzzy: 1.25 }
const SUMMARY_WEIGHTS: Weights = { exact: 1, prefix: 0.75, fuzzy: 0.5 }

export type CommandSearchMatch = { command: string; summary: string; usage: string; score: number }

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 0 && !STOP_WORDS.has(word))
}

function wordScore(query: string, words: readonly string[], weights: Weights): number {
  let best = 0
  for (const word of words) {
    if (word === query) {
      return weights.exact
    }
    // `deliverable` finds `deliver`, but `report` must not find `repo`.
    const prefix =
      (query.length >= 3 && word.startsWith(query)) || (word.length >= 5 && query.startsWith(word))
    if (prefix) {
      best = Math.max(best, weights.prefix)
    } else if (
      query.length >= 4 &&
      Math.abs(word.length - query.length) <= 2 &&
      levenshtein(query, word) <= (query.length >= 7 ? 2 : 1)
    ) {
      best = Math.max(best, weights.fuzzy)
    }
  }
  return best
}

function scoreSpec(spec: CommandSpec, queryWords: readonly string[]): number {
  const nameWords = specPaths(spec).flatMap((path) => tokenize(path.join(' ')))
  const keywordWords = spec.searchKeywords ? spec.searchKeywords.flatMap(tokenize) : []
  const summaryWords = tokenize(spec.summary)
  let score = 0
  for (const query of queryWords) {
    score += Math.max(
      wordScore(query, nameWords, NAME_WEIGHTS),
      wordScore(query, keywordWords, KEYWORD_WEIGHTS),
      wordScore(query, summaryWords, SUMMARY_WEIGHTS)
    )
  }
  return score
}

/** Commands the role can discover, best match first: command words weigh more than summary words. */
export function searchCommands(
  specs: readonly CommandSpec[],
  query: string,
  role: CliCallerRole
): CommandSearchMatch[] {
  const queryWords = [...new Set(tokenize(query))]
  if (queryWords.length === 0) {
    return []
  }
  return (
    specs
      .filter((spec) => isDiscoverableBy(spec, role))
      .map((spec) => ({
        command: spec.path.join(' '),
        summary: spec.summary,
        usage: spec.usage,
        score: scoreSpec(spec, queryWords)
      }))
      .filter((match) => match.score > 0)
      .sort(
        (a, b) =>
          b.score - a.score ||
          a.command.split(' ').length - b.command.split(' ').length ||
          a.command.localeCompare(b.command)
      )
      // Drop the long tail that matched one weak word when others matched them all.
      .filter((match, _index, ranked) => match.score * 2 >= (ranked[0]?.score ?? 0))
      .slice(0, MAX_MATCHES)
  )
}

function clip(line: string): string {
  return Buffer.byteLength(line) <= MATCH_LINE_MAX_BYTES
    ? line
    : `${line.slice(0, MATCH_LINE_MAX_BYTES - 3).trimEnd()}...`
}

export function formatCommandSearch(query: string, matches: readonly CommandSearchMatch[]): string {
  if (query.length === 0) {
    return 'Pass words to search for, e.g. `knotport help --search deliver item`.'
  }
  const echo =
    query.length > QUERY_ECHO_MAX_CHARS ? `${query.slice(0, QUERY_ECHO_MAX_CHARS - 3)}...` : query
  if (matches.length === 0) {
    return `No commands match "${echo}". Try other words, or run \`knotport --help\` for every group.`
  }
  const width = Math.min(28, Math.max(...matches.map((match) => match.command.length)))
  const footer = 'Run `knotport <command> --help` for usage.'
  const lines = [`Commands matching "${echo}":`]
  for (const match of matches) {
    const line = clip(`  ${match.command.padEnd(width)}  ${match.summary}`)
    if (Buffer.byteLength([...lines, line, footer].join('\n')) > SEARCH_HELP_BYTE_BUDGET) {
      break
    }
    lines.push(line)
  }
  lines.push(footer)
  return lines.join('\n')
}
