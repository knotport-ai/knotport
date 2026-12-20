import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Translate } from '@/i18n/use-translate'
import { AGENT_CLI_UPDATE_AGENTS } from '../../../../../shared/agent-launch/installation/agent-cli-update'
import { agentCliUpdateIdentity } from './agent-cli-update-identity'

const t: Translate = (_key, fallback) => fallback

describe('CLI update identity', () => {
  it.each(AGENT_CLI_UPDATE_AGENTS)('has a name and a brand mark for %s', (agent) => {
    const { name, icon } = agentCliUpdateIdentity(agent, t)
    expect(name).toBeTruthy()
    const markup = renderToStaticMarkup(icon)
    expect(markup).toMatch(/<(svg|img)\b/)
    expect(markup).not.toContain('>?</text>')
  })

  it('uses the same Claude Code name and brand mark for the cask name', () => {
    const canonical = agentCliUpdateIdentity('claude', t)
    const alias = agentCliUpdateIdentity('claude-code', t)
    expect(alias.name).toBe('Claude Code')
    expect(alias.name).toBe(canonical.name)
    expect(renderToStaticMarkup(alias.icon)).toBe(renderToStaticMarkup(canonical.icon))
    expect(renderToStaticMarkup(alias.icon)).toContain('#D97757')
  })

  it.each([
    ['codex', 'Codex CLI', /<svg\b/],
    ['gemini', 'Gemini', /<img\b/],
    ['gh', 'GitHub CLI', /<svg\b/],
    ['knotport', 'Knotport', /<img\b/],
    ['example-cli', 'example-cli', />\?<\/text>/]
  ])('resolves the name and icon for %s', (agent, name, mark) => {
    const identity = agentCliUpdateIdentity(agent, t)
    expect(identity.name).toBe(name)
    expect(renderToStaticMarkup(identity.icon)).toMatch(mark)
  })
})
