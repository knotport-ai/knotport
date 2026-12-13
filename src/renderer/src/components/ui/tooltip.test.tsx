// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './tooltip'

afterEach(() => {
  cleanup()
})

describe('TooltipContent', () => {
  it('applies bounded max-width, wrapping, snug leading, and frosted glass surface by default', () => {
    render(
      <TooltipProvider>
        <Tooltip open>
          <TooltipTrigger asChild>
            <button type="button">Trigger</button>
          </TooltipTrigger>
          <TooltipContent>
            Sync desktop/next-preview into desktop/feature-navigation with full migration details
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    )

    const content = document.querySelector<HTMLElement>('[data-slot="tooltip-content"]')
    expect(content).not.toBeNull()
    expect(content?.className).toContain('knotport-popover-glass')
    expect(content?.className).toContain(
      'max-w-[min(320px,calc(100vw-1rem),var(--radix-tooltip-content-available-width,100vw))]'
    )
    expect(content?.className).toContain('whitespace-normal')
    expect(content?.className).toContain('break-words')
    expect(content?.className).toContain('leading-snug')
    expect(content?.className).not.toContain('whitespace-nowrap')
  })

  it('allows explicitly narrower max-width overrides and normal wrapping', () => {
    render(
      <TooltipProvider>
        <Tooltip open>
          <TooltipTrigger asChild>
            <button type="button">Trigger</button>
          </TooltipTrigger>
          <TooltipContent wrap="normal" className="max-w-72">
            Narrow wrapped tooltip
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    )

    const content = document.querySelector<HTMLElement>('[data-slot="tooltip-content"]')
    expect(content).not.toBeNull()
    expect(content?.className).toContain('max-w-72')
    expect(content?.className).not.toContain(
      'max-w-[min(320px,calc(100vw-1rem),var(--radix-tooltip-content-available-width,100vw))]'
    )
    expect(content?.className).toContain('whitespace-normal')
    expect(content?.className).toContain('break-words')
    expect(content?.className).toContain('text-wrap')
    expect(content?.className).not.toContain('whitespace-nowrap')
  })
})
