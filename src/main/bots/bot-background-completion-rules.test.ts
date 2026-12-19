// Bot rules promise a later turn after background work only to agents checked to start one.
import { describe, expect, it } from 'vitest'
import { botRulesSections } from './bot-preamble'
import { withTeamSharingOn } from './team-share/team-sharing-switch.test-fixture'

const LATER_TURN =
  'If background work you started finishes after this turn, Knotport starts a later turn to report it.'

describe('bot rules on a later turn after background work', () => {
  it('state it for a known agent and say nothing about it for Codex or an unproven agent', () => {
    expect(botRulesSections('claude').rules).toContain(LATER_TURN)
    for (const agent of ['codex', 'cursor'] as const) {
      const { rules } = botRulesSections(agent)
      expect(rules).not.toContain('background work you started')
      expect(rules).not.toContain('started on its own')
    }
  })

  it('keeps teammate imperative process scripts out of bot rules when team sharing is off', () => {
    const off = botRulesSections('claude').rules
    expect(off).not.toContain('one for each teammate it is shared with')
    expect(off).not.toContain('the Home Chat of the person who asked')
    expect(off).not.toContain('the person this chat is for')
  })

  describe('with team sharing on', () => {
    const offSection = botRulesSections('claude')
    withTeamSharingOn()

    it('keeps a distinct cache entry when team sharing is enabled', () => {
      const onSection = botRulesSections('claude')
      expect(onSection).not.toBe(offSection)
      expect(onSection.rules).toContain(LATER_TURN)
    })
  })
})
