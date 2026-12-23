// @vitest-environment happy-dom

import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentSemanticLoader } from './AgentSemanticLoader'

const loader = (root: HTMLElement): HTMLElement =>
  root.querySelector<HTMLElement>('[data-agent-semantic-loader]')!

function setReducedMotion(matches: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: matches && query.includes('reduced-motion'),
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {}
  }))
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('AgentSemanticLoader', () => {
  it('announces its label politely and hides the drawing', () => {
    const { container } = render(<AgentSemanticLoader state="working" label="Working" />)
    const root = loader(container)
    expect(root.getAttribute('role')).toBe('status')
    expect(root.getAttribute('aria-live')).toBe('polite')
    expect(root.textContent).toBe('Working')
    expect(root.querySelector('canvas')?.getAttribute('aria-hidden')).toBe('true')
  })

  it('says nothing of its own beside visible words', () => {
    const { container } = render(<AgentSemanticLoader state="thinking" />)
    expect(loader(container).hasAttribute('role')).toBe(false)
    expect(loader(container).textContent).toBe('')
  })

  it('keeps one canvas through every change of state', () => {
    const { container, rerender } = render(<AgentSemanticLoader state="thinking" size={18} />)
    const canvas = container.querySelector('canvas')
    for (const state of ['working', 'waiting', 'error', 'done', 'stopped'] as const) {
      rerender(<AgentSemanticLoader state={state} size={18} />)
      expect(loader(container).dataset.agentSemanticLoader).toBe(state)
      expect(container.querySelector('canvas')).toBe(canvas)
    }
    expect(loader(container).style.width).toBe('18px')
  })

  it('asks for no animation frame under reduced motion', () => {
    const request = vi.fn(() => 1)
    vi.stubGlobal('requestAnimationFrame', request)
    vi.stubGlobal('cancelAnimationFrame', () => {})
    setReducedMotion(true)
    const reduced = render(<AgentSemanticLoader state="thinking" />)
    reduced.rerender(<AgentSemanticLoader state="error" />)
    expect(request).not.toHaveBeenCalled()
    reduced.unmount()
    setReducedMotion(false)
    render(<AgentSemanticLoader state="thinking" />)
    expect(request).toHaveBeenCalled()
  })
})
