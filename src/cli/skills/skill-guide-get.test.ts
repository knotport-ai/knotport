import { readdirSync, readFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadCanonicalGuides, requireTopic } from './bundled-skill-guide-table'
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

  it('requires English specs and coordination in the orchestration guide and start-a-worker card', async () => {
    for (const profile of ['guided', 'frontier-native']) {
      const guide = await runSkillsCli([
        'skills',
        'get',
        'knotport-orchestration',
        '--profile',
        profile
      ])
      expect(guide.stdout).toContain(
        'write coordination rules, commit guidelines, specs and worker/bot messages in English; reply to the user in their language.'
      )
    }
    const card = await runSkillsCli([
      'skills',
      'get',
      'knotport-orchestration',
      '--card',
      'start-a-worker'
    ])
    expect(card.stdout).toContain('Write multiline English specs to')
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

      for (const card of guide.cards) {
        const cardPath = resolve(REPO_ROOT, 'skill-guides', guide.name, 'cards', `${card.name}.md`)
        const cardSource = readFileSync(cardPath, 'utf8').replace(/\r\n/g, '\n')
        expect(card.topic).toBe(guide.name)
        expect(card.markdown).toBe(cardSource)
        expect(card.bytes).toBe(Buffer.byteLength(cardSource, 'utf8'))
        expect(card.bytes).toBeLessThanOrEqual(2500)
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

describe('knotport skills get former topic names', () => {
  const FORMER_TOPIC = 'computer-use'
  const CURRENT_TOPIC = 'knotport-computer-use'

  it('serves the current guide for the former computer-use topic', async () => {
    for (const flags of [[], ['--full'], ['--json'], ['--profile', 'frontier-native']]) {
      const current = await runSkillsCli(['skills', 'get', CURRENT_TOPIC, ...flags])
      const former = await runSkillsCli(['skills', 'get', FORMER_TOPIC, ...flags])
      expect(current.exitCode, flags.join(' ')).toBeUndefined()
      expect(current.stdout, flags.join(' ')).toContain(`name: ${CURRENT_TOPIC}`)
      expect(former.stderr, flags.join(' ')).toBe('')
      expect(former, flags.join(' ')).toEqual(current)
    }

    const asJson = await runSkillsCli(['skills', 'get', FORMER_TOPIC, '--json'])
    expect(JSON.parse(asJson.stdout)).toMatchObject({ name: CURRENT_TOPIC })
  })

  it('keeps former topics out of the topic list and rejects unknown topics', async () => {
    const guides = await loadCanonicalGuides()
    const topicNames = guides.map((guide) => guide.name)
    expect(topicNames).toContain(CURRENT_TOPIC)
    expect(topicNames).not.toContain(FORMER_TOPIC)

    const list = await runSkillsCli(['skills', 'list', '--json'])
    const listed: { topics: { name: string }[] } = JSON.parse(list.stdout)
    expect(listed.topics.map((topic) => topic.name)).toEqual(topicNames)

    const unknown = await runSkillsCli(['skills', 'get', 'does-not-exist'])
    expect(unknown.exitCode).toBe(1)
    expect(unknown.stdout).toBe('')
    expect(unknown.stderr.split('\n')[0]).toBe(
      `Unknown skill topic "does-not-exist". Available topics: ${topicNames.join(', ')}`
    )
  })

  it('resolves the topic every installable stub requests to its own guide', async () => {
    const guides = await loadCanonicalGuides()
    const stubFiles = readdirSync(resolve(REPO_ROOT, 'skill-stubs')).filter((file) =>
      file.endsWith('.md')
    )
    expect(stubFiles.length).toBeGreaterThan(0)
    for (const file of stubFiles) {
      const name = basename(file, '.md')
      const stub = readFileSync(resolve(REPO_ROOT, 'skills', name, 'SKILL.md'), 'utf8')
      const topic = /^KNOTPORT skills get (\S+)\r?$/m.exec(stub)?.[1]
      expect(topic, file).toBeDefined()
      expect(requireTopic(new Map([['topic', topic ?? '']]), guides).name, file).toBe(name)
    }
  })
})

describe('knotport skills list and skills get --card', () => {
  const EXPECTED_CARDS: readonly { topic: string; name: string }[] = [
    { topic: 'knotport-orchestration', name: 'ask-and-reply' },
    { topic: 'knotport-orchestration', name: 'pick-up-results' },
    { topic: 'knotport-orchestration', name: 'place-remote' },
    { topic: 'knotport-orchestration', name: 'start-a-worker' },
    { topic: 'knotport-orchestration', name: 'teardown' },
    { topic: 'knotport-cli', name: 'deliver-to-owner' },
    { topic: 'knotport-cli', name: 'report-status' }
  ]

  it('lists all seven intent cards with summaries and exact byte counts <= 2500 in skills list --json', async () => {
    const result = await runSkillsCli(['skills', 'list', '--json'])
    expect(result.exitCode).toBeUndefined()
    const payload: {
      topics: {
        name: string
        description: string
        cards: { name: string; summary: string; bytes: number }[]
      }[]
    } = JSON.parse(result.stdout)

    const listedCards = payload.topics.flatMap((topic) =>
      topic.cards.map((card) => ({ topic: topic.name, ...card }))
    )
    expect(listedCards).toHaveLength(EXPECTED_CARDS.length)

    for (const expected of EXPECTED_CARDS) {
      const entry = listedCards.find(
        (card) => card.topic === expected.topic && card.name === expected.name
      )
      expect(entry, `${expected.topic}/${expected.name}`).toBeDefined()
      const diskPath = resolve(
        REPO_ROOT,
        'skill-guides',
        expected.topic,
        'cards',
        `${expected.name}.md`
      )
      const expectedBytes = Buffer.byteLength(
        readFileSync(diskPath, 'utf8').replace(/\r\n/g, '\n'),
        'utf8'
      )
      expect(entry?.summary.length).toBeGreaterThan(10)
      expect(entry?.bytes).toBe(expectedBytes)
      expect(entry?.bytes).toBeLessThanOrEqual(2500)
    }

    const textResult = await runSkillsCli(['skills', 'list'])
    expect(textResult.exitCode).toBeUndefined()
    expect(textResult.stdout).toContain('card start-a-worker (')
    expect(textResult.stdout).toContain('card deliver-to-owner (')
    expect(textResult.stdout.trimEnd().split('\n').at(-1)).toBe(
      'Fetch a card: knotport skills get <topic> --card <name>'
    )
  })

  it('accepts skills show and positional card arguments cleanly', async () => {
    const diskPath = resolve(
      REPO_ROOT,
      'skill-guides',
      'knotport-orchestration',
      'cards',
      'start-a-worker.md'
    )
    const expectedMarkdown = readFileSync(diskPath, 'utf8').replace(/\r\n/g, '\n')

    for (const argv of [
      ['skills', 'show', 'knotport-orchestration', '--card', 'start-a-worker'],
      ['skills', 'show', 'knotport-orchestration', 'start-a-worker'],
      ['skills', 'get', 'knotport-orchestration', 'start-a-worker']
    ]) {
      const result = await runSkillsCli(argv)
      expect(result.exitCode, argv.join(' ')).toBeUndefined()
      expect(result.stdout, argv.join(' ')).toBe(expectedMarkdown)
    }
  })

  it('round-trips exact verbatim bytes for every bundled skill card', async () => {
    for (const { topic, name } of EXPECTED_CARDS) {
      const diskPath = resolve(REPO_ROOT, 'skill-guides', topic, 'cards', `${name}.md`)
      const expectedMarkdown = readFileSync(diskPath, 'utf8').replace(/\r\n/g, '\n')
      const expectedBytes = Buffer.byteLength(expectedMarkdown, 'utf8')

      const bare = await runSkillsCli(['skills', 'get', topic, '--card', name])
      expect(bare.exitCode).toBeUndefined()
      expect(bare.stdout).toBe(expectedMarkdown)
      expect(Buffer.byteLength(bare.stdout, 'utf8')).toBe(expectedBytes)
      expect(expectedBytes).toBeLessThanOrEqual(2500)

      const pathQualified = await runSkillsCli([
        'skills',
        'get',
        topic,
        '--card',
        `cards/${name}.md`
      ])
      expect(pathQualified.exitCode).toBeUndefined()
      expect(pathQualified.stdout).toBe(expectedMarkdown)

      const asJson = await runSkillsCli(['skills', 'get', topic, '--card', name, '--json'])
      expect(asJson.exitCode).toBeUndefined()
      expect(JSON.parse(asJson.stdout)).toMatchObject({
        name: topic,
        card: name,
        topic,
        bytes: expectedBytes,
        markdown: expectedMarkdown
      })
    }
  })

  it('returns clear errors for unknown cards, topics without cards, and invalid flag combinations', async () => {
    const unknown = await runSkillsCli([
      'skills',
      'get',
      'knotport-orchestration',
      '--card',
      'does-not-exist'
    ])
    expect(unknown.exitCode).toBe(1)
    expect(unknown.stderr).toContain('Unknown card "does-not-exist" for knotport-orchestration.')
    expect(unknown.stderr).toContain('start-a-worker')
    expect(unknown.stderr).toContain('pick-up-results')
    expect(unknown.stderr).toContain('place-remote')
    expect(unknown.stderr).toContain('ask-and-reply')
    expect(unknown.stderr).toContain('teardown')

    const noCards = await runSkillsCli(['skills', 'get', 'listening-copilot', '--card', 'anything'])
    expect(noCards.exitCode).toBe(1)
    expect(noCards.stderr).toContain('Guide "listening-copilot" has no bundled cards.')

    const missingValue = await runSkillsCli(['skills', 'get', 'knotport-orchestration', '--card'])
    expect(missingValue.exitCode).toBe(1)
    expect(missingValue.stderr).toContain('Missing required --card')

    const conflictFull = await runSkillsCli([
      'skills',
      'get',
      'knotport-orchestration',
      '--card',
      'start-a-worker',
      '--full'
    ])
    expect(conflictFull.exitCode).toBe(1)
    expect(conflictFull.stderr).toContain('Use --card alone')
  })
})
