import { describe, expect, it } from 'vitest'
import { terminalTabSurface } from './use-tab-pane-surface'

describe('terminalTabSurface', () => {
  it('paints the tab with the terminal background', () => {
    expect(
      terminalTabSurface({ mode: 'dark', theme: { background: '#282c34' }, forcedColors: false }, 1)
    ).toEqual({ '--tab-surface': '#282c34' })
  })

  it('mixes a see-through terminal with the card and gives an opposite terminal its own label color', () => {
    expect(
      terminalTabSurface(
        { mode: 'dark', theme: { background: '#ffffff' }, forcedColors: false },
        0.9
      )
    ).toEqual({
      '--tab-surface': 'color-mix(in srgb, #ffffff 90%, var(--shell-card-surface))',
      '--tab-pane-foreground': '#18181b'
    })
  })

  it('leaves forced colors to the system', () => {
    expect(
      terminalTabSurface({ mode: 'dark', theme: { background: '#282c34' }, forcedColors: true }, 1)
    ).toBeUndefined()
  })
})
