// Which commands of a shell script could have set the status it exited with.

import { shellCode } from './native-chat-opened-pull-requests'

export type ShellStage = {
  /** The stage's words, without its assignments and wrappers; quoted text reads as `''`. */
  words: string[]
  /** Its error output goes somewhere the script's own output may not show. */
  hidesErrors: boolean
  /** It assigns text that may run a command, whose status is then its own: `a="$(false)"`. */
  assignsOutput: boolean
}
type ShellPipeline = { after: string; stages: ShellStage[] }

/** Substitutions fill in words; their own status is not the command's. */
const SUBSTITUTION = /[$<>]\([^()]*\)|`[^`]*`/gu
const ASSIGNMENT = /^[A-Za-z_]\w*=/u
/** A redirection, then an operator, then a word. */
const TOKEN = /(\d?>{1,2}[&|]?\d?|&>{1,2}|<{1,3}&?)|(&&|\|\||\|&?|[;&\n])|[^\s;&|<>]+/gu
/** Words that may stand before the program a stage runs. */
const WRAPPERS = new Set(['command', 'env', 'nice'])
/** Compound commands, and commands that can end the script or change what its status means. */
const UNREADABLE_PROGRAMS = new Set(
  'if then elif else fi for while until do done case esac function select { } [[ ! exit return exec eval source . trap wait'.split(
    ' '
  )
)

function readPipelines(script: string): ShellPipeline[] {
  const stage = (): ShellStage => ({ words: [], hidesErrors: false, assignsOutput: false })
  const pipelines: ShellPipeline[] = [{ after: ';', stages: [stage()] }]
  const code = shellCode(script).replace(SUBSTITUTION, "''")
  for (const [token, redirection, operator] of code.matchAll(TOKEN)) {
    const { stages } = pipelines.at(-1)!
    const current = stages.at(-1)!
    if (redirection !== undefined) {
      current.hidesErrors ||= /^2|&/u.test(redirection)
    } else if (operator === undefined) {
      if (current.words.length === 0 && ASSIGNMENT.test(token)) {
        current.assignsOutput ||= token.includes("''")
      } else if (current.words.length > 0 || !WRAPPERS.has(token)) {
        current.words.push(token)
      }
    } else if (operator === '|' || operator === '|&') {
      current.hidesErrors ||= operator === '|&'
      stages.push(stage())
    } else if (operator !== '\n' || current.words.length > 0) {
      // A line break after an operator, or a blank line, ends nothing.
      pipelines.push({ after: operator, stages: [stage()] })
    }
  }
  // A plain assignment cannot fail.
  return pipelines.filter(({ stages }) =>
    stages.some(({ words, assignsOutput }) => words.length > 0 || assignsOutput)
  )
}

/** Every stage whose failure could be the status `script` failed with; null for a script this cannot
 *  read. `settles` names a stage that, ending a pipeline, alone sets its status. */
export function shellStagesThatCouldFail(
  script: string,
  settles: (stage: ShellStage) => boolean
): ShellStage[] | null {
  const pipelines = readPipelines(script)
  const all = pipelines.flatMap(({ stages }) => stages)
  if (
    all.some(
      ({ words }) =>
        UNREADABLE_PROGRAMS.has(words[0] ?? '') || words.some((word) => /[()]/u.test(word))
    )
  ) {
    return null
  }
  const options = all.filter(({ words }) => words[0] === 'set').flatMap(({ words }) => words)
  if (options.some((word) => /^-[A-Za-z]*e|^errexit$/u.test(word))) {
    return all
  }
  const pipefail = options.includes('pipefail')
  let failing: ShellPipeline[] = []
  for (const pipeline of pipelines) {
    // `a && b` fails as either did; `a || b` only as `b` did; after `;` only the rest counts.
    failing = pipeline.after === '&&' ? [...failing, pipeline] : [pipeline]
  }
  return failing.flatMap(({ stages }) => {
    const last = stages.at(-1)!
    return !pipefail && settles(last) ? [last] : stages
  })
}
