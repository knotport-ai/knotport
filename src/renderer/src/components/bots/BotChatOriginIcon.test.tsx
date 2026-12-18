// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { BotChatStatusSlot } from './BotChatOriginIcon'

afterEach(cleanup)

function renderSlot(live: BotChatTreeChat['live'], unread?: boolean): HTMLElement {
  const { container } = render(
    <TooltipProvider>
      <BotChatStatusSlot chat={{ origin: 'side', live }} unread={unread} />
    </TooltipProvider>
  )
  return container
}

/** The glyph wrapper the cutouts are drawn on: the slot's first child. */
function glyphStyle(container: HTMLElement): string {
  const dot = container.querySelector('[data-glyph-unread-dot]')!
  return dot.parentElement!.firstElementChild!.getAttribute('style') ?? ''
}

describe('BotChatStatusSlot', () => {
  it('marks an unread chat with a dot on the glyph corner, ringed by a cutout', () => {
    const container = renderSlot('idle', true)
    const dot = container.querySelector('[data-glyph-unread-dot]')!
    expect(dot.className).toContain('bg-unread-badge')
    expect(dot.className).toContain('size-[5px]')
    expect(glyphStyle(container)).toContain('circle at calc(100% - 1.5px) 1.5px')
    expect(glyphStyle(container)).not.toContain('intersect')
  })

  it('keeps a live corner badge and the unread dot in separate cutouts', () => {
    const container = renderSlot('needs-you', true)
    const style = glyphStyle(container)
    expect(style.split('radial-gradient')).toHaveLength(3)
    expect(style).toContain('mask-composite: intersect')
  })

  it('shows no dot for a read chat', () => {
    const container = renderSlot('idle')
    expect(container.querySelector('[data-glyph-unread-dot]')).toBeNull()
  })
})
