import { createElement } from 'react'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { expect, it, vi } from 'vitest'
import { ALL_TUI_AGENTS } from '../../../../src/shared/agent-launch/catalog/tui-agent-display-names'
import { MobileAgentIcon } from './MobileAgentIcon'

const theme = vi.hoisted(() => ({ scheme: 'light' }))

vi.mock('react-native', () => ({
  View: 'View',
  Text: 'Text',
  Image: 'Image',
  StyleSheet: { create: (styles: unknown) => styles }
}))
vi.mock('lucide-react-native', () => ({ Terminal: 'Terminal' }))
vi.mock('../../theme/mobile-theme', () => ({ radii: { mark: 2 } }))
vi.mock('../../theme/use-mobile-color-scheme', () => ({
  useMobileColors: () => ({ textPrimary: '#111', textMuted: '#555' }),
  useMobileColorScheme: () => theme.scheme
}))

it.each(['light', 'dark'])('renders every known identity without fallback text in %s', (scheme) => {
  theme.scheme = scheme
  let renderer!: ReactTestRenderer
  const identities = [...ALL_TUI_AGENTS, 'dsb']
  act(() => {
    renderer = create(
      createElement(
        'View',
        null,
        identities.map((agentId) => createElement(MobileAgentIcon, { key: agentId, agentId }))
      )
    )
  })
  try {
    expect(renderer.root.findAllByType(MobileAgentIcon)).toHaveLength(identities.length)
    const names = renderer.root
      .findAll((node) => typeof node.type === 'string')
      .map((node) => String(node.type))
    expect(names).not.toContain('Text')
    expect(names.filter((name) => name === 'Image' || name === 'Svg')).toHaveLength(
      identities.length
    )
  } finally {
    act(() => renderer.unmount())
  }
})
