// The pull requests a bot names, by link or `owner/repo#n`, as items link them. Code and quoted lines are
// examples, and a reference marked as an issue, by a label before it (`**Issue**:`) or by an issue link
// for the same number anywhere in the words, is no pull request. A repository named alone
// (`workbench-mobile #9`) is a pull request once the repositories Knotport knows for the bot name its owner;
// when they don't, it is left for the bot to link itself.
import recognition from '../i18n/locales/input-recognition-zh.json'
import { parseGitHubPrRefOrLink } from './bot-item-reference'
import { botTextWithoutCode } from './bot-readable-text'

const PR_IN_TEXT =
  /https?:\/\/(?:www\.)?github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d*|(?<![\w/.-])[\w.-]+\/[\w.-]+#[1-9]\d*\b(?![./-]\w)/gi
/** A repository named without its owner, then its number: `workbench-mobile #9`, `workbench-mobile#9`. */
const SHORT_PR = /(?<![\w/.#-])([A-Za-z][\w.-]*[A-Za-z0-9])\s?#([1-9]\d*)\b(?![./-]\w)/g
/** Words before `#n` that name no repository. */
const NOT_A_REPO =
  /^(?:pr|prs|pull|issue|issues|item|items|ticket|bug|no|number|ci|run|build|step|task|see|and|or|in|on|of|to|the|a|an|is|was|at|by|for|from|with|via)$/i
/** Marked as an issue just before it: `issue #55`, `Issue owner/repo#55`. */
const ISSUE_BEFORE = /\b(?:issues?|bug\s+report)\s*$/i
const ISSUE_BEFORE_ZH = new RegExp(recognition.botPrRefs.issueBefore)
/** What may stand between a label and its reference: emphasis, a colon in either width, an opening
 *  bracket (`- **Issue**: [owner/repo#55](...)`, `**Issue:** owner/repo#55`). */
const LABEL_TAIL = /[\s*_`~:\uFF1A[(\uFF08\u3010]+$/
/** An issue's own link, `github.com/owner/repo/issues/n`: that number is no pull request. */
const ISSUE_LINK = /https?:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)\/issues\/([1-9]\d*)/gi

export type BotItemPrRefContext = {
  /** The `owner/repo` names Knotport knows for the bot: its items' links and its workspace's repositories. */
  repos: readonly string[]
}

export type BotItemPrRefsRead = {
  /** Every pull request the words name, each once, as `owner/repo#n`. */
  refs: string[]
  /** Repository-only references no known repository resolves, as written. */
  unresolved: string[]
}

function markedIssue(text: string, index: number): boolean {
  const before = text.slice(Math.max(0, index - 32), index).replace(LABEL_TAIL, '')
  return ISSUE_BEFORE.test(before) || ISSUE_BEFORE_ZH.test(before)
}

/** The `owner/repo#n` of every issue `text` links, lowercased. */
function linkedIssues(text: string): Set<string> {
  return new Set(
    [...text.matchAll(ISSUE_LINK)].map(([, owner, repo, number]) =>
      `${owner}/${repo}#${number}`.toLowerCase()
    )
  )
}

function resolveShort(name: string, context: BotItemPrRefContext | undefined): string | null {
  const repos = [...new Set((context?.repos ?? []).map((repo) => repo.toLowerCase()))]
  const named = repos.filter((repo) => repo.endsWith(`/${name.toLowerCase()}`))
  if (named.length === 1) {
    return named[0]!
  }
  if (named.length > 1) {
    return null
  }
  // A repository Knotport has not seen yet, under the one owner every known repository shares.
  const owners = [...new Set(repos.map((repo) => repo.slice(0, repo.indexOf('/'))))]
  return owners.length === 1 && /[-_.]/.test(name) ? `${owners[0]}/${name.toLowerCase()}` : null
}

/** The pull requests `texts` name, and the repository-only ones that stay unresolved. */
export function botItemPrRefsRead(
  texts: readonly (string | null | undefined)[],
  context?: BotItemPrRefContext
): BotItemPrRefsRead {
  const refs: string[] = []
  const unresolved: string[] = []
  const issues = new Set<string>()
  for (const raw of texts) {
    const text = botTextWithoutCode(raw ?? '')
    for (const issue of linkedIssues(text)) {
      issues.add(issue)
    }
    const taken: [number, number][] = []
    for (const match of text.matchAll(PR_IN_TEXT)) {
      taken.push([match.index, match.index + match[0].length])
      const ref = markedIssue(text, match.index) ? null : parseGitHubPrRefOrLink(match[0])
      if (ref) {
        refs.push(ref)
      }
    }
    for (const match of text.matchAll(SHORT_PR)) {
      const [written, name, number] = match
      const inside = taken.some(([from, to]) => match.index >= from && match.index < to)
      if (inside || NOT_A_REPO.test(name!) || markedIssue(text, match.index)) {
        continue
      }
      const repo = resolveShort(name!, context)
      const ref = repo ? parseGitHubPrRefOrLink(`${repo}#${number}`) : null
      if (ref) {
        refs.push(ref)
      } else if (/[-_.]/.test(name!)) {
        unresolved.push(written.replace(/\s+/g, ' '))
      }
    }
  }
  return {
    refs: [
      ...new Map(
        refs.filter((ref) => !issues.has(ref.toLowerCase())).map((ref) => [ref.toLowerCase(), ref])
      ).values()
    ],
    unresolved: [...new Set(unresolved)]
  }
}

/** Every pull request `texts` name in full, each once, as `owner/repo#n`. */
export function botItemPrRefsInText(...texts: (string | null | undefined)[]): string[] {
  return botItemPrRefsRead(texts).refs
}
