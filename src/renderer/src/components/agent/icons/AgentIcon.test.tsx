// @vitest-environment happy-dom

import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { getAgentCatalog } from '@/lib/agent-catalog/agent-catalog'
import { searchAgentPickerEntries } from '@/lib/agent-catalog/agent-picker-search'
import { ALL_TUI_AGENTS } from '../../../../../shared/agent-launch/catalog/tui-agent-display-names'
import { AgentIcon } from './AgentIcon'
import { AgentTypeIcon } from './agent-type-icon'
import { AgentVariantIcon } from './AgentVariantIcon'

describe('built-in agent artwork', () => {
  it('uses brand assets at every size, including status rows, bot badges and cloud identities', () => {
    expect(getAgentCatalog()).toHaveLength(48)
    expect(ALL_TUI_AGENTS).toHaveLength(49)
    for (const agent of ALL_TUI_AGENTS) {
      for (const element of [
        <AgentIcon agent={agent} key="9" size={9} />,
        <AgentTypeIcon agentType={agent} key="12" size={12} />,
        <AgentVariantIcon agent={agent} key="16" size={16} />,
        <AgentIcon agent={agent} key="20" size={20} monochrome />
      ]) {
        const html = renderToStaticMarkup(element)
        expect(html, agent).not.toContain('<text')
        expect(html, agent).toMatch(/<path|<img [^>]*src="[^"]+"/)
      }
    }
    expect(renderToStaticMarkup(<AgentIcon agent="dsb" />)).toEqual(
      renderToStaticMarkup(<AgentIcon agent="dsh" />)
    )
    expect(renderToStaticMarkup(<AgentIcon agent={null} />)).toContain('?')
  })

  it('ships paired theme marks with monochrome styling', () => {
    for (const agent of ['qoder', 'qoder-cn', 'kimi', 'dsh', 'jcode', 'zcode'] as const) {
      const html = renderToStaticMarkup(<AgentIcon agent={agent} monochrome />)
      expect(html).toContain('dark:hidden')
      expect(html).toContain('dark:block')
      expect(html).toContain('grayscale')
    }
  })

  it.each([
    ['WorkBuddy', 'codebuddy'],
    ['codebuddy-code', 'codebuddy'],
    ['cbc', 'codebuddy'],
    ['kimi-code', 'kimi'],
    ['@bytedance/doubao-cli', 'doubao'],
    ['\u8c46\u5305', 'doubao']
  ])('finds %s without adding a duplicate provider', (query, id) => {
    expect(searchAgentPickerEntries(getAgentCatalog(), query)[0]?.id).toBe(id)
    expect(getAgentCatalog().filter((entry) => entry.id === id)).toHaveLength(1)
  })
})
