import { describe, expect, it } from 'vitest'
import {
  GUIDED_PROFILE_END_MARKER,
  GUIDED_PROFILE_START_MARKER,
  validateGuideProfileMarkers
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
