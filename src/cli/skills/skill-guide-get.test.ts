import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadCanonicalGuides } from './bundled-skill-guide-table'
import {
  filterGuideProfileBlocks,
  GUIDED_PROFILE_END_MARKER,
  GUIDED_PROFILE_START_MARKER,
  HARNESS_PROFILE_ENV,
  validateGuideProfileMarkers
} from './skill-guide-profile-filter'
import { main } from '../index'

const REPO_ROOT = resolve(__dirname, '../../..')

async function runSkillsCli(
  argv: string[]
): Promise<{ stdout: string; stderr: string; exitCode: number | undefined }> {
  const stdoutChunks: string[] = []
  const stderrChunks: string[] = []
  const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    stdoutChunks.push(String(chunk))
    return true
  })
  const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    stderrChunks.push(String(chunk))
    return true
  })
  const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    stderrChunks.push(`${args.map(String).join(' ')}\n`)
  })
  const previousExitCode = process.exitCode
  process.exitCode = undefined
  try {
    await main(argv)
    return {
      stdout: stdoutChunks.join(''),
      stderr: stderrChunks.join(''),
      exitCode: process.exitCode
    }
  } finally {
    stdoutSpy.mockRestore()
    stderrSpy.mockRestore()
    consoleErrorSpy.mockRestore()
    process.exitCode = previousExitCode
  }
}

beforeEach(() => {
  vi.stubEnv(HARNESS_PROFILE_ENV, undefined)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('skill guide profile marker validation and filtering', () => {
  it('strips guided blocks and normalizes blank lines for frontier-native while preserving them for guided', () => {
    const sample = [
      '# Title',
      '',
      'Core line.',
      '',
      GUIDED_PROFILE_START_MARKER,
      '',
      '## Guided section',
      '',
      'Step 1.',
      'Step 2.',
      '',
      GUIDED_PROFILE_END_MARKER,
      '',
      '## Next core section',
      '',
      'Done.',
      ''
    ].join('\n')

    const frontier = filterGuideProfileBlocks(sample, 'frontier-native')
    expect(frontier).toBe(
      ['# Title', '', 'Core line.', '', '## Next core section', '', 'Done.', ''].join('\n')
    )
    expect(frontier).not.toContain('Guided section')
    expect(frontier).not.toContain('<!-- profile:')
    expect(frontier).not.toMatch(/\n{3,}/)

    const guided = filterGuideProfileBlocks(sample, 'guided')
    expect(guided).toBe(
      [
        '# Title',
        '',
        'Core line.',
        '',
        '## Guided section',
        '',
        'Step 1.',
        'Step 2.',
        '',
        '## Next core section',
        '',
        'Done.',
        ''
      ].join('\n')
    )
    expect(guided).not.toContain('<!-- profile:')
    expect(guided).not.toMatch(/\n{3,}/)
  })

  it('normalizes trailing and list-inline guided blocks cleanly', () => {
    const sample = [
      '- Core A',
      GUIDED_PROFILE_START_MARKER,
      '- Guided B',
      GUIDED_PROFILE_END_MARKER,
      '- Core C',
      '',
      GUIDED_PROFILE_START_MARKER,
      'Trailing guided note.',
      GUIDED_PROFILE_END_MARKER,
      ''
    ].join('\n')

    expect(filterGuideProfileBlocks(sample, 'frontier-native')).toBe('- Core A\n- Core C\n')
    expect(filterGuideProfileBlocks(sample, 'guided')).toBe(
      '- Core A\n- Guided B\n- Core C\n\nTrailing guided note.\n'
    )
  })

  it('ignores profile marker text inside fenced code blocks', () => {
    const sample = [
      '# Docs',
      '',
      '```markdown',
      GUIDED_PROFILE_START_MARKER,
      'Example only (unclosed inside fence)',
      '```',
      ''
    ].join('\n')

    expect(() => validateGuideProfileMarkers(sample, 'docs.md')).not.toThrow()
    expect(filterGuideProfileBlocks(sample, 'frontier-native')).toBe(sample)
    expect(filterGuideProfileBlocks(sample, 'guided')).toBe(sample)
  })

  it('throws on unclosed, unmatched, nested, or malformed profile markers', () => {
    expect(() =>
      validateGuideProfileMarkers(`# Guide\n${GUIDED_PROFILE_START_MARKER}\nBody\n`, 'guide.md')
    ).toThrow(/guide\.md:2: unclosed/)

    expect(() =>
      validateGuideProfileMarkers(`# Guide\n${GUIDED_PROFILE_END_MARKER}\n`, 'guide.md')
    ).toThrow(/guide\.md:2: unmatched/)

    expect(() =>
      validateGuideProfileMarkers(
        `${GUIDED_PROFILE_START_MARKER}\n${GUIDED_PROFILE_START_MARKER}\n${GUIDED_PROFILE_END_MARKER}\n`,
        'guide.md'
      )
    ).toThrow(/guide\.md:2: nested or unclosed/)

    expect(() =>
      validateGuideProfileMarkers('<!-- profile: guided -->\nBody\n', 'guide.md')
    ).toThrow(/guide\.md:1: malformed profile marker/)

    expect(() =>
      validateGuideProfileMarkers('<!-- profile: frontier-native:start -->\nBody\n', 'guide.md')
    ).toThrow(/guide\.md:1: malformed profile marker/)
  })
})

describe('knotport skills get --profile', () => {
  it('strips guided blocks for frontier-native and keeps them for guided on knotport-cli', async () => {
    const frontier = await runSkillsCli([
      'skills',
      'get',
      'knotport-cli',
      '--profile',
      'frontier-native'
    ])
    expect(frontier.exitCode).toBeUndefined()
    expect(frontier.stdout).toContain('## When to fetch this')
    expect(frontier.stdout).not.toContain('### Multi-workspace disambiguation')
    expect(frontier.stdout).not.toContain('<!-- profile:')
    expect(frontier.stdout).not.toMatch(/\n{3,}/)

    const guided = await runSkillsCli(['skills', 'get', 'knotport-cli', '--profile', 'guided'])
    expect(guided.exitCode).toBeUndefined()
    expect(guided.stdout).toContain('### Multi-workspace disambiguation')
    expect(guided.stdout).not.toContain('<!-- profile:')

    const defaulted = await runSkillsCli(['skills', 'get', 'knotport-cli'])
    expect(defaulted.stdout).toBe(guided.stdout)
  })

  it('filters knotport-orchestration and bundled references per profile', async () => {
    const orchFrontier = await runSkillsCli([
      'skills',
      'get',
      'knotport-orchestration',
      '--profile',
      'frontier-native'
    ])
    expect(orchFrontier.exitCode).toBeUndefined()
    expect(orchFrontier.stdout).toContain('The host enforces fan-out limits.')
    expect(orchFrontier.stdout).not.toContain('### Guided checklist')
    expect(orchFrontier.stdout).not.toContain('<!-- profile:')

    const orchGuided = await runSkillsCli([
      'skills',
      'get',
      'knotport-orchestration',
      '--profile',
      'guided'
    ])
    expect(orchGuided.stdout).toContain('### Guided checklist')
    expect(orchGuided.stdout).not.toContain('<!-- profile:')

    const botsFrontier = await runSkillsCli([
      'skills',
      'get',
      'knotport-cli',
      '--reference',
      'bots',
      '--profile',
      'frontier-native'
    ])
    expect(botsFrontier.exitCode).toBeUndefined()
    expect(botsFrontier.stdout).toContain('## Take over a workspace')
    expect(botsFrontier.stdout).toContain('## Chief of Staff views')
    expect(botsFrontier.stdout).not.toContain('Suggested handoff prompt template')

    const botsGuided = await runSkillsCli([
      'skills',
      'get',
      'knotport-cli',
      '--reference',
      'bots',
      '--profile',
      'guided'
    ])
    expect(botsGuided.stdout).toContain('Suggested handoff prompt template')
  })

  it('honors KNOTPORT_HARNESS_PROFILE when --profile is omitted and lets --profile override it', async () => {
    vi.stubEnv(HARNESS_PROFILE_ENV, 'frontier-native')

    const fromEnv = await runSkillsCli(['skills', 'get', 'knotport-orchestration', '--json'])
    expect(fromEnv.exitCode).toBeUndefined()
    const envPayload: Record<string, unknown> = JSON.parse(fromEnv.stdout)
    expect(envPayload).toMatchObject({
      name: 'knotport-orchestration',
      profile: 'frontier-native'
    })
    expect(envPayload.markdown).toEqual(expect.any(String))
    expect(String(envPayload.markdown)).not.toContain('### Guided checklist')

    const overridden = await runSkillsCli([
      'skills',
      'get',
      'knotport-orchestration',
      '--profile',
      'guided',
      '--json'
    ])
    const overridePayload: Record<string, unknown> = JSON.parse(overridden.stdout)
    expect(overridePayload).toMatchObject({ profile: 'guided' })
    expect(String(overridePayload.markdown)).toContain('### Guided checklist')
  })

  it('rejects invalid or missing --profile values', async () => {
    const invalid = await runSkillsCli(['skills', 'get', 'knotport-cli', '--profile', 'invalid'])
    expect(invalid.exitCode).toBe(1)
    expect(invalid.stderr).toContain('--profile must be one of frontier-native, guided.')

    const empty = await runSkillsCli(['skills', 'get', 'knotport-cli', '--profile'])
    expect(empty.exitCode).toBe(1)
    expect(empty.stderr).toContain('Missing value for --profile')
  })

  it('keeps bundled guides, references, and installed skill stubs version-matched', async () => {
    const guides = await loadCanonicalGuides()
    for (const guide of guides) {
      const sourcePath = resolve(REPO_ROOT, 'skill-guides', `${guide.name}.md`)
      const source = readFileSync(sourcePath, 'utf8').replace(/\r\n/g, '\n')
      expect(guide.markdown).toBe(source)
      expect(() => validateGuideProfileMarkers(guide.markdown, sourcePath)).not.toThrow()

      for (const reference of guide.references) {
        const refPath = resolve(
          REPO_ROOT,
          'skill-guides',
          guide.name,
          'references',
          `${reference.name}.md`
        )
        const refSource = readFileSync(refPath, 'utf8').replace(/\r\n/g, '\n')
        expect(reference.markdown).toBe(refSource)
        expect(() => validateGuideProfileMarkers(reference.markdown, refPath)).not.toThrow()
      }

      const stubPath = resolve(REPO_ROOT, 'skills', guide.name, 'SKILL.md')
      const stub = readFileSync(stubPath, 'utf8').replace(/\r\n/g, '\n')
      const guideFrontmatter = /^---[ \t]*\n[\s\S]*?\n---[ \t]*\n/.exec(source)?.[0]
      const stubFrontmatter = /^---[ \t]*\n[\s\S]*?\n---[ \t]*\n/.exec(stub)?.[0]
      expect(guideFrontmatter).toBeTruthy()
      expect(stubFrontmatter).toBe(guideFrontmatter)
    }
  })
})
