// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { BotPanelStickyHeader } from './BotPanelStickyHeader'

afterEach(cleanup)

const band = (): string[] => {
  const element = document.querySelector('[data-bot-panel-sticky-header]')
  return [...(element?.classList ?? [])]
}

it('draws its own divider only when nothing in it ends in a hairline', () => {
  const { rerender } = render(<BotPanelStickyHeader>Bot</BotPanelStickyHeader>)
  expect(band()).toContain('data-[scrolled-under]:after:opacity-100')
  expect(band()).toContain('pb-2.5')
  rerender(<BotPanelStickyHeader endsInHairline>Bot</BotPanelStickyHeader>)
  expect(band().filter((name) => name.includes('after:'))).toEqual([])
  // The band stops on that hairline: rows never show between it and the band's edge.
  expect(band().filter((name) => /^-?[mp]b-/.test(name))).toEqual([])
})
