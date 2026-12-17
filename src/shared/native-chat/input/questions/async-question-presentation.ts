import type { AskQuestion } from './native-chat-ask-types'

// Only a pair of standalone lines followed by an explicit Markdown divider opts in.
// Keep ordinary prose, lists and code together. Never shorten the source used for replies.
const REVIEW_INTRO = /^([^\r\n]+)\r?\n\r?\n([^\r\n]+)\r?\n\r?\n---\r?\n\r?\n/
const BLOCK_START = /^(?:\s|[#>]|`{3}|~{3}|(?:[-*+]|\d+[.)])(?:\s|$))/

export function asyncQuestionPresentation({ question }: AskQuestion): {
  title: string
  summary?: string
  details?: string
} {
  const intro = REVIEW_INTRO.exec(question)
  if (intro) {
    const [, title, summary] = intro
    const details = question.slice(intro[0].length)
    if (!BLOCK_START.test(title) && !BLOCK_START.test(summary) && details.trim()) {
      return { title, summary, details }
    }
  }
  return { title: question }
}
