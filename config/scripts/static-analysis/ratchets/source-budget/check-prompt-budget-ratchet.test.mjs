import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  formatCountBaseline,
  parseCountBaseline
} from '../../ratchet-baseline/ratchet-baseline.mjs'
import {
  BASELINE_PATH,
  HEADER,
  collectPromptBudgets,
  collectPromptSectionLines,
  countLines,
  main
} from './check-prompt-budget-ratchet.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../../..')

describe('countLines', () => {
  it.each([
    ['empty text', '', 0],
    ['single line without trailing newline', 'hello', 1],
    ['single line with trailing newline', 'hello\n', 1],
    ['two LF lines with trailing newline', 'a\nb\n', 2],
    ['two CRLF lines with trailing newline', 'a\r\nb\r\n', 2],
    ['trailing blank line', 'a\nb\n\n', 3]
  ])('counts %s', (_label, text, expected) => {
    expect(countLines(text)).toBe(expected)
  })
})

describe('collectPromptSectionLines', () => {
  it('measures AST spans for bot prompt arrays and excludes leading comments', () => {
    const preamble = [
      '// leading comment',
      'const BOT_TOOLS = [',
      "  '- tool one',",
      "  '- tool two'",
      ']',
      '',
      'const BOT_BOUNDARY_RULES = (agent: string): string[] => [',
      '  `- rule for ${agent}`',
      ']',
      ''
    ].join('\n')
    const guidance = [
      'export const BOT_TOOL_GUIDANCE = [',
      "  '- tool detail'",
      ']',
      'const botItemRules = [',
      "  '- item rule'",
      ']',
      'export const BOT_PROCESS_GUIDANCE = (agent: string): string[] => [',
      '  `- rule for ${agent}`',
      ']',
      'const FIRST_RUN_RULES = [',
      "  '- first run'",
      ']',
      ''
    ].join('\n')

    expect(
      Object.fromEntries(collectPromptSectionLines('src/main/bots/bot-preamble.ts', preamble))
    ).toEqual({
      'src/main/bots/bot-preamble.ts:BOT_TOOLS': 4,
      'src/main/bots/bot-preamble.ts:BOT_BOUNDARY_RULES': 3
    })
    expect(
      Object.fromEntries(
        collectPromptSectionLines('src/main/bots/bot-process-guidance.ts', guidance)
      )
    ).toEqual({
      'src/main/bots/bot-process-guidance.ts:BOT_TOOL_GUIDANCE': 3,
      'src/main/bots/bot-process-guidance.ts:botItemRules': 3,
      'src/main/bots/bot-process-guidance.ts:BOT_PROCESS_GUIDANCE': 3,
      'src/main/bots/bot-process-guidance.ts:FIRST_RUN_RULES': 3
    })
  })

  it('measures the worker protocol template literal spans', () => {
    const source = [
      '/** Constant instructions only. */',
      'const WORKER_PROTOCOL_CONTRACT = `line one',
      'line two',
      'line three`',
      'const WORKER_PROTOCOL_CADENCE = `line four`',
      ''
    ].join('\n')

    const sections = collectPromptSectionLines(
      'src/main/runtime/orchestration/workers/launch/worker-protocol-text.ts',
      source
    )
    expect(Object.fromEntries(sections)).toEqual({
      'src/main/runtime/orchestration/workers/launch/worker-protocol-text.ts:WORKER_PROTOCOL_CONTRACT': 3,
      'src/main/runtime/orchestration/workers/launch/worker-protocol-text.ts:WORKER_PROTOCOL_CADENCE': 1
    })
  })
})

describe('prompt-budget ratchet', () => {
  const tempRoots = []

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    while (tempRoots.length > 0) {
      rmSync(tempRoots.pop(), { recursive: true, force: true })
    }
  })

  function createFixtureRepo() {
    vi.stubEnv('KNOTPORT_CODE_QUALITY_BASE', 'HEAD')
    const root = mkdtempSync(path.join(tmpdir(), 'prompt-budget-ratchet-'))
    tempRoots.push(root)

    const writeRepoFile = (rel, content) => {
      const fullPath = path.join(root, rel)
      mkdirSync(path.dirname(fullPath), { recursive: true })
      writeFileSync(fullPath, content)
    }

    writeRepoFile(
      'src/main/bots/bot-preamble.ts',
      [
        '// comment line 1',
        '// comment line 2',
        'const BOT_TOOLS = [',
        "  '- tool one',",
        "  '- tool two'",
        ']',
        'const BOT_BOUNDARY_RULES = (): string[] => [',
        "  '- rule one'",
        ']',
        ''
      ].join('\n')
    )
    writeRepoFile(
      'src/main/runtime/orchestration/workers/launch/worker-protocol.ts',
      ['export const WORKER_PROTOCOL = `line 1', 'line 2`', ''].join('\n')
    )
    writeRepoFile(
      'src/main/runtime/orchestration/workers/launch/worker-dispatch-preamble.ts',
      ['export function buildDispatchPreamble(): string {', "  return 'ok'", '}', ''].join('\n')
    )
    writeRepoFile('skill-guides/knotport-cli.md', ['# CLI', '', 'Line 1', 'Line 2', ''].join('\n'))
    writeRepoFile(
      'skill-guides/knotport-cli/references/bots.md',
      ['# Bots', '', 'Detail 1', 'Detail 2', ''].join('\n')
    )

    const git = (...args) =>
      execFileSync(
        'git',
        ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args],
        { cwd: root }
      )

    git('init', '-q')
    git('add', '.')
    git('commit', '-qm', 'init')

    const initial = collectPromptBudgets(root)
    writeRepoFile(BASELINE_PATH, formatCountBaseline(initial, HEADER))
    git('add', BASELINE_PATH)
    git('commit', '-qm', 'add baseline')

    return { root, writeRepoFile }
  }

  it('passes cleanly at the current repository baseline', () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(main(REPO_ROOT)).toBe(0)
    expect(errorSpy).not.toHaveBeenCalled()
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('prompt-budget ratchet OK'))
  })

  it('fails with a clear diagnostic when a tracked skill guide grows above baseline', () => {
    const { root, writeRepoFile } = createFixtureRepo()
    writeRepoFile(
      'skill-guides/knotport-cli.md',
      ['# CLI', '', 'Line 1', 'Line 2', 'Line 3', ''].join('\n')
    )

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(main(root)).toBe(1)

    const output = errorSpy.mock.calls.flat().join('\n')
    expect(output).toContain('skill-guides/knotport-cli.md: 5 line(s), baseline allows 4.')
  })

  it('fails when a tracked prompt section grows even if whole-file line count stays unchanged', () => {
    const { root, writeRepoFile } = createFixtureRepo()
    writeRepoFile(
      'src/main/bots/bot-preamble.ts',
      [
        '// comment line 1',
        'const BOT_TOOLS = [',
        "  '- tool one',",
        "  '- tool two',",
        "  '- tool three'",
        ']',
        'const BOT_BOUNDARY_RULES = (): string[] => [',
        "  '- rule one'",
        ']',
        ''
      ].join('\n')
    )

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(main(root)).toBe(1)

    const output = errorSpy.mock.calls.flat().join('\n')
    expect(output).toContain(
      'src/main/bots/bot-preamble.ts:BOT_TOOLS: 5 line(s), baseline allows 4.'
    )
  })

  it('supports --prune to tighten the baseline when line counts shrink and never raises grown rows', () => {
    const { root, writeRepoFile } = createFixtureRepo()
    writeRepoFile('skill-guides/knotport-cli.md', ['# CLI', '', 'Line 1', ''].join('\n'))
    writeRepoFile(
      'skill-guides/knotport-cli/references/bots.md',
      ['# Bots', '', 'Detail 1', 'Detail 2', 'Detail 3', ''].join('\n')
    )

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(main(root, '--prune')).toBe(0)
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('prompt-budget baseline pruned'))

    const pruned = parseCountBaseline(readFileSync(path.join(root, BASELINE_PATH), 'utf8'))
    expect(pruned.get('skill-guides/knotport-cli.md')).toBe(3)
    expect(pruned.get('skill-guides/knotport-cli/references/bots.md')).toBe(4)

    // The grown guide still fails until trimmed back to baseline.
    expect(main(root)).toBe(1)
    expect(errorSpy.mock.calls.flat().join('\n')).toContain(
      'skill-guides/knotport-cli/references/bots.md: 5 line(s), baseline allows 4.'
    )

    // Once trimmed back to baseline, the ratchet passes cleanly.
    writeRepoFile(
      'skill-guides/knotport-cli/references/bots.md',
      ['# Bots', '', 'Detail 1', 'Detail 2', ''].join('\n')
    )
    errorSpy.mockClear()
    expect(main(root)).toBe(0)
    expect(errorSpy).not.toHaveBeenCalled()
  })
})
