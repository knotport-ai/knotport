import { describe, expect, it } from 'vitest'
import {
  GUIDED_PROFILE_END_MARKER,
  GUIDED_PROFILE_START_MARKER,
  SKILL_CARD_MAX_BYTES,
  findAllCapsBoosters,
  validateGuideProfileMarkers,
  validateSkillCard
} from './generate-bundled-skill-guides.mjs'

describe('generate-bundled-skill-guides profile marker lint', () => {
  it('accepts properly paired guided markers and ignores fenced examples', () => {
    const valid = [
      '# Guide',
      '',
      GUIDED_PROFILE_START_MARKER,
      'Guided step.',
      GUIDED_PROFILE_END_MARKER,
      '',
      '```md',
      GUIDED_PROFILE_START_MARKER,
      '```',
      ''
    ].join('\n')

    expect(() => validateGuideProfileMarkers(valid, 'skill-guides/example.md')).not.toThrow()
  })

  it('fails immediately on unclosed, unmatched, nested, or malformed markers', () => {
    expect(() =>
      validateGuideProfileMarkers(
        `# Guide\n${GUIDED_PROFILE_START_MARKER}\nMissing end\n`,
        'skill-guides/bad.md'
      )
    ).toThrow(/skill-guides\/bad\.md:2: unclosed/)

    expect(() =>
      validateGuideProfileMarkers(`# Guide\n${GUIDED_PROFILE_END_MARKER}\n`, 'skill-guides/bad.md')
    ).toThrow(/skill-guides\/bad\.md:2: unmatched/)

    expect(() =>
      validateGuideProfileMarkers(
        `${GUIDED_PROFILE_START_MARKER}\n${GUIDED_PROFILE_START_MARKER}\n${GUIDED_PROFILE_END_MARKER}\n`,
        'skill-guides/bad.md'
      )
    ).toThrow(/skill-guides\/bad\.md:2: nested or unclosed/)

    expect(() =>
      validateGuideProfileMarkers('<!-- profile: guided -->\n', 'skill-guides/bad.md')
    ).toThrow(/skill-guides\/bad\.md:1: malformed profile marker/)
  })
})

describe('skill card frontmatter, size, and booster validation', () => {
  it('accepts valid cards with technical acronyms and computes exact UTF-8 bytes', () => {
    const card = [
      '---',
      'name: start-a-worker',
      'topic: knotport-orchestration',
      'summary: When to delegate work and pass JSON or PR links.',
      '---',
      '',
      '# Start a worker',
      '',
      'Use the CLI with `--json` and end silently with `NO_REPLY`.',
      ''
    ].join('\n')

    const parsed = validateSkillCard(card, {
      sourcePath: 'skill-guides/knotport-orchestration/cards/start-a-worker.md',
      expectedName: 'start-a-worker',
      expectedTopic: 'knotport-orchestration'
    })
    expect(parsed).toMatchObject({
      name: 'start-a-worker',
      topic: 'knotport-orchestration',
      summary: 'When to delegate work and pass JSON or PR links.',
      bytes: Buffer.byteLength(card, 'utf8')
    })
    expect(findAllCapsBoosters(card)).toEqual([])
  })

  it('rejects cards missing frontmatter fields or exceeding 2500 bytes', () => {
    expect(() =>
      validateSkillCard('# No frontmatter\n', {
        sourcePath: 'skill-guides/knotport-cli/cards/bad.md'
      })
    ).toThrow(/no YAML frontmatter/)

    const oversized = [
      '---',
      'name: huge',
      'topic: knotport-cli',
      'summary: Oversized card.',
      '---',
      '',
      'a'.repeat(SKILL_CARD_MAX_BYTES),
      ''
    ].join('\n')
    expect(() =>
      validateSkillCard(oversized, {
        sourcePath: 'skill-guides/knotport-cli/cards/huge.md',
        expectedName: 'huge',
        expectedTopic: 'knotport-cli'
      })
    ).toThrow(/exceeding the 2500-byte limit/)
  })

  it('rejects ALL-CAPS emphasis boosters in skill cards', () => {
    const boosted = [
      '---',
      'name: loud',
      'topic: knotport-cli',
      'summary: Loud card.',
      '---',
      '',
      'CRITICAL: ALWAYS check and NEVER skip this.',
      ''
    ].join('\n')

    expect(findAllCapsBoosters(boosted)).toEqual([
      { line: 7, token: 'CRITICAL' },
      { line: 7, token: 'ALWAYS' },
      { line: 7, token: 'NEVER' }
    ])
    expect(() =>
      validateSkillCard(boosted, {
        sourcePath: 'skill-guides/knotport-cli/cards/loud.md',
        expectedName: 'loud',
        expectedTopic: 'knotport-cli'
      })
    ).toThrow(/forbidden ALL-CAPS booster/)
  })
})
