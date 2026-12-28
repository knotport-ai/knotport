// `grep` and `rg` exit 1 when nothing matched. That answers the search, so it is not a failed step.

import type { NativeChatToolCallBlock, NativeChatToolResultBlock } from '../native-chat-types'
import { shellStagesThatCouldFail, type ShellStage } from './native-chat-shell-pipelines'
import { nativeChatFullCommand } from './native-chat-tool-input-text'

const SEARCH_PROGRAMS = new Set(['grep', 'egrep', 'fgrep', 'zgrep', 'rg'])
/** Commands that never fail without saying why, so beside no error the status is another's. */
const PROGRAMS_THAT_SAY_WHY = new Set(
  'cd echo printf pwd true : export set ls cat sort uniq head tail wc cut tr'.split(' ')
)

/** An agent CLI states the code as the output's first line when it reports a failed command. */
const EXIT_CODE_LINE = /^\s*(?:Error:\s*)?Exit code:?\s*(\d+)\s*(?:\n|$)/i
/** What a search that counts prints for a file, or for its input, without a match. */
const COUNTED_NONE = /^(?:.*:)?0$/u
const COUNT_FLAG = /^-(?:-count(?:-matches)?$|[A-Za-z]*c)/u

const programOf = ({ words }: ShellStage): string => (words[0] ?? '').replace(/^.*\//u, '')

function stageSearches(stage: ShellStage): boolean {
  const program = programOf(stage)
  if (program !== 'git') {
    return SEARCH_PROGRAMS.has(program)
  }
  const { words } = stage
  let at = 1
  while (words[at]?.startsWith('-')) {
    // `-C path` and `-c name=value` stand before the subcommand.
    at += /^-[Cc]$/u.test(words[at]!) ? 2 : 1
  }
  return words[at] === 'grep'
}

function stageCounts({ words }: ShellStage): boolean {
  const end = words.indexOf('--')
  return (end === -1 ? words : words.slice(0, end)).some((word) => COUNT_FLAG.test(word))
}

/** The code a call exited with, as its host recorded it or as its output states it. */
export function nativeChatCallExitCode(
  call: Pick<NativeChatToolCallBlock, 'exitCode'>,
  result: NativeChatToolResultBlock | undefined
): number | null {
  const stated = EXIT_CODE_LINE.exec(result?.output ?? '')
  const code = call.exitCode ?? (stated ? Number(stated[1]) : null)
  return Number.isSafeInteger(code) ? code : null
}

/** Whether a call exited 1 only because its search matched nothing: the status can have come from no
 *  other command, and the output is empty or counts none. */
export function nativeChatSearchFoundNothing(
  call: NativeChatToolCallBlock,
  result: NativeChatToolResultBlock | undefined
): boolean {
  if (nativeChatCallExitCode(call, result) !== 1) {
    return false
  }
  const said = (result?.output ?? '').replace(EXIT_CODE_LINE, '').trim()
  if (said !== '' && !said.split('\n').every((line) => COUNTED_NONE.test(line.trim()))) {
    return false
  }
  const command = nativeChatFullCommand(call.input)
  const stages = command === null ? null : shellStagesThatCouldFail(command, stageSearches)
  const searches = stages?.filter(stageSearches) ?? []
  return (
    searches.length > 0 &&
    (said === '' || searches.some(stageCounts)) &&
    stages!.every(
      (stage) =>
        stageSearches(stage) || (PROGRAMS_THAT_SAY_WHY.has(programOf(stage)) && !stage.hidesErrors)
    )
  )
}
