import { describe, expect, it } from 'vitest'
import type { NativeChatToolCallBlock, NativeChatToolResultBlock } from '../native-chat-types'
import { nativeChatCallExitCode, nativeChatSearchFoundNothing } from './native-chat-empty-search'
import { nativeChatToolLineView } from './native-chat-tool-line-view'
import { nativeChatToolRunOutcome } from './native-chat-tool-run-outcome'

const command = (
  script: string,
  exitCode: number | undefined = undefined
): NativeChatToolCallBlock => ({
  type: 'tool-call',
  name: 'Bash',
  input: { command: script },
  callId: 'c',
  state: 'failed',
  ...(exitCode === undefined ? {} : { exitCode })
})
const said = (output: string): NativeChatToolResultBlock => ({
  type: 'tool-result',
  output,
  callId: 'c',
  isError: true
})

describe('a search that matched nothing', () => {
  it.each([
    'grep -rn "beds" notes',
    'rg "beds" notes',
    'cd garden && rg "beds | paths" notes',
    'cd garden &&\n  rg beds notes',
    '# Which beds have peas?\nrg peas notes',
    'git grep beds',
    'git -C garden grep beds',
    'LC_ALL=C grep beds notes.md',
    "LC_ALL='C' grep beds notes.md",
    'kind=beds && rg $kind notes',
    'ls notes | grep beds',
    'pnpm list | grep beds',
    'cat <<EOF > beds.md\nfalse\nEOF\nrg peas beds.md',
    'rg peas $(ls notes | head -3)',
    'rg beds notes 2>/dev/null',
    'false; rg beds notes',
    'test -d notes || rg beds .',
    // Whatever stopped the script here, it was one of two searches.
    'grep -q peas notes.md && grep beds notes.md',
    'rg beds notes && echo found',
    // Only a shell that takes a pipeline's status from any stage exits 1 here, so it is the search's.
    '/usr/bin/grep beds notes.md | sort'
  ])('is answered, not failed: %s', (script) => {
    expect(nativeChatSearchFoundNothing(command(script, 1), said(''))).toBe(true)
    // An agent CLI that keeps no code states it in the output.
    expect(nativeChatSearchFoundNothing(command(script), said('Exit code 1'))).toBe(true)
  })

  it.each([
    ['grep -c beds notes.md', '0'],
    ['grep -ric beds notes', 'notes/a.md:0\nnotes/b.md:0'],
    ['rg -c --include-zero beds notes', 'notes/a.md:0'],
    ['rg --count beds notes', ''],
    ['cd garden && git grep --count beds', '0\n'],
    ['cat notes.md | grep -c beds', '0']
  ])('is answered where it counts none: %s', (script, output) => {
    expect(nativeChatSearchFoundNothing(command(script, 1), said(output))).toBe(true)
    expect(nativeChatSearchFoundNothing(command(script), said(`Exit code 1\n${output}`))).toBe(true)
  })

  it.each([
    ['another program', 'pnpm test', ''],
    ['a search that said why', 'grep beds missing.md', 'grep: missing.md: No such file'],
    ['a search the script never reached', 'false && rg beds notes', ''],
    ['a check before the search', 'test -d notes && rg beds notes', ''],
    ['a quiet failure before the search', 'cd garden 2>/dev/null && rg beds notes', ''],
    ['an assignment that ran a command', 'kind="$(false)" && rg "$kind" notes', ''],
    ['an unquoted one', 'kind=$(false) && rg $kind notes', ''],
    ['a pipeline whose last stage failed', 'printf beds | grep beds | false', ''],
    ['a stage before the search where any stage counts', 'set -o pipefail; false | grep beds', ''],
    ['any command where the first failure ends the script', 'set -e\nfalse\nrg beds notes', ''],
    ['a script that ends itself', '[ -d notes ] || exit 1; rg beds notes', ''],
    ['a command after the search', 'grep beds notes.md && false', ''],
    ['a statement after the search', 'grep beds notes.md; pnpm test', ''],
    ['a search that was to find nothing', '! grep -q beds notes.md', ''],
    ['a search inside a compound command', 'if rg beds notes; then false; fi', ''],
    ['a search inside a subshell', '(false && rg beds notes)', ''],
    ['the word in quotes', 'echo "a | grep b" && false', ''],
    ['the word as an argument', 'git commit -m grep', ''],
    ['a zero no search counted', 'grep beds notes.md', '0'],
    ['a count that found some', 'grep -c beds a.md && false', '2']
  ])('leaves %s a failure', (_case, script, output) => {
    expect(nativeChatSearchFoundNothing(command(script, 1), said(output))).toBe(false)
  })

  it.each([
    ['rg beds missing', ''],
    ['grep -c beds missing.md', '0'],
    ['grep -c beds missing.md', 'grep: missing.md: No such file or directory']
  ])('leaves a search that broke a failure: %s', (script, output) => {
    expect(nativeChatSearchFoundNothing(command(script, 2), said(output))).toBe(false)
    expect(nativeChatSearchFoundNothing(command(script), said(`Exit code 2\n${output}`))).toBe(
      false
    )
  })

  it.each([
    ['rg "beds" notes', ''],
    ['grep -c beds notes.md', '0']
  ])('counts in no run and marks no step: %s', (script, output) => {
    const search = command(script, 1)
    expect(nativeChatToolRunOutcome([search, said(output)], {}).failedCallCount).toBe(0)
    expect(nativeChatToolLineView(search, said(output))).toMatchObject({
      failed: false,
      failedExitCode: null
    })
  })

  it('still counts and marks a failure that only looks like one', () => {
    const unreached = command('false && rg beds notes', 1)
    expect(nativeChatToolRunOutcome([unreached, said('')], {}).failedCallCount).toBe(1)
    expect(nativeChatToolLineView(unreached, said(''))).toMatchObject({
      failed: true,
      failedExitCode: 1
    })
  })
})

describe('the code a call exited with', () => {
  it('takes the recorded one over the one its output states', () => {
    expect(nativeChatCallExitCode(command('pnpm test', 3), said('Exit code 1'))).toBe(3)
    expect(nativeChatCallExitCode(command('pnpm test'), said('Exit code: 2\nboom'))).toBe(2)
    expect(nativeChatCallExitCode(command('pnpm test'), said('the exit code 2 means'))).toBeNull()
  })

  it('shows on a failed command only', () => {
    const failed = command('pnpm test', 2)
    expect(nativeChatToolLineView(failed, said('boom')).failedExitCode).toBe(2)
    const ended: NativeChatToolCallBlock = { ...failed, state: 'completed', exitCode: 0 }
    const result = { ...said('fine'), isError: false }
    expect(nativeChatToolLineView(ended, result).failedExitCode).toBeNull()
  })
})
