// Whether a reply is about a worker's report, by the words they share. It only matters where a reply may
// be about something else: the owner asked another question in that turn, or several reports are waiting
// for one. Without such a word, also when the two are in different languages, a report stays untold: that
// costs one more message, while a wrong guess would cost its result.

export type ReportWords = {
  messageId: string
  /** The worker's name, and its report's subject and file. */
  named: string
  report: string
  /** What else the turn that replied was asked; null when it had only reports. */
  beside: string | null
}

/** Words any report or reply has. */
const COMMON = new Set(
  `about after again also been before being both came could does done down each else ended even every
  file files finish finished first from have here into item items just last left less like made make many
  more most much need needs next none note nothing only once other over owner part ready report reported
  result results same says should since some still such sure than that their them then there these they
  thing this those three time told very want well were what when where which while will with work worked
  worker working would your`.split(/\s+/)
)
const COMMON_PAIRS = new Set(
  '完成 报告 结果 工作 已经 我们 你的 可以 没有 一个 这个 文件 如下 现在 需要 问题 以及 所有 进行 目前'.split(
    ' '
  )
)
const HAN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu

/** A text's own words, and each pair of neighbours in text written without spaces. */
export function wordsOf(text: string): Set<string> {
  const lower = text.toLowerCase()
  const words = new Set<string>()
  for (const word of lower.replace(HAN, ' ').match(/[\p{L}\p{N}]+(?:\.\p{N}+)*/gu) ?? []) {
    if ((word.length >= 4 || /\d/.test(word)) && !COMMON.has(word)) {
      words.add(word)
    }
  }
  for (const run of lower.match(HAN) ?? []) {
    const letters = [...run]
    for (let at = 0; at + 1 < letters.length; at++) {
      const pair = `${letters[at]}${letters[at + 1]}`
      if (!COMMON_PAIRS.has(pair)) {
        words.add(pair)
      }
    }
  }
  return words
}

const isPair = (word: string): boolean => /^\P{ASCII}{2}$/u.test(word)
const isShortNumber = (word: string): boolean => /^\p{N}{1,2}$/u.test(word)

const without = (words: Set<string>, others: readonly Set<string>[]): Set<string> =>
  new Set([...words].filter((word) => !others.some((other) => other.has(word))))

/** Shared words a report of this many needs before a reply is about it. */
const enoughOf = (words: number): number => (words <= 4 ? 1 : words <= 20 ? 2 : 3)

/** What any text may have by chance, such as "3", is half a word. */
function weightIn(reply: Set<string>, words: readonly string[], isHalf: (word: string) => boolean) {
  return words.reduce((sum, word) => sum + (reply.has(word) ? (isHalf(word) ? 0.5 : 1) : 0), 0)
}

function speaksOf(reply: Set<string>, named: Set<string>, report: Set<string>): boolean {
  const inName = weightIn(reply, [...named], (word) => isPair(word) || isShortNumber(word))
  const others = [...report].filter((word) => !named.has(word))
  return inName + weightIn(reply, others, isShortNumber) / enoughOf(report.size) >= 1
}

/** The reports a reply told the owner of. The only one its turn was about counts on this reply alone,
 *  whatever it says. Of several, or with something else asked as well (`beside`), one counts only when the
 *  reply has words of its own, which no other report and nothing that was asked had. */
export function reportsToldBy(reply: string, reports: readonly ReportWords[]): string[] {
  if (reports.length === 1 && reports[0]!.beside === null) {
    return [reports[0]!.messageId]
  }
  const read = reports.map(({ messageId, named, report, beside }) => ({
    messageId,
    said: without(wordsOf(reply), [wordsOf(beside ?? '')]),
    named: wordsOf(named),
    report: wordsOf(report)
  }))
  return read
    .filter((one) => {
      const theirs = read.flatMap((other) => (other === one ? [] : [other.named, other.report]))
      return speaksOf(one.said, without(one.named, theirs), without(one.report, theirs))
    })
    .map(({ messageId }) => messageId)
}
