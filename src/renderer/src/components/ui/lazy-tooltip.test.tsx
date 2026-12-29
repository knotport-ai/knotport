// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LazyTooltip } from './lazy-tooltip'
import {
  openTooltips,
  restPointerOn,
  scrollUnderPointer,
  takePointerOff
} from './text-overflow.test-fixture'
import { TooltipContent, TooltipProvider } from './tooltip'

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function wait(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}
const states = (): (string | null)[] => openTooltips().map((tip) => tip.state)

function Row({ name, when }: { name: string; when?: () => boolean }): React.JSX.Element {
  return (
    <LazyTooltip when={when} content={<TooltipContent>{`About ${name}`}</TooltipContent>}>
      <button type="button">{name}</button>
    </LazyTooltip>
  )
}

const row = (name: string) => (): HTMLElement => screen.getByRole('button', { name })

describe('LazyTooltip', () => {
  it('mounts nothing of the tooltip until the first hover', () => {
    render(
      <TooltipProvider>
        <Row name="one" />
      </TooltipProvider>
    )
    expect(document.querySelector('[data-slot="tooltip-trigger"]')).toBeNull()
    restPointerOn(row('one'))
    expect(document.querySelector('[data-slot="tooltip-trigger"]')).not.toBeNull()
  })

  it('opens under a pointer that came to rest with the move that armed it', () => {
    render(
      <TooltipProvider>
        <Row name="one" />
      </TooltipProvider>
    )
    restPointerOn(row('one'))
    wait(399)
    expect(states()).toEqual([])
    wait(1)
    expect(states()).toEqual(['delayed-open'])
  })

  it('stays shut for a row that scrolling brought under a still pointer', () => {
    render(
      <TooltipProvider>
        <Row name="one" />
      </TooltipProvider>
    )
    scrollUnderPointer(row('one'))
    wait(1000)
    expect(states()).toEqual([])
  })

  it('keeps the focus of a trigger it mounts again on hover', () => {
    let allowed = false
    render(
      <TooltipProvider>
        <Row name="one" when={() => allowed} />
      </TooltipProvider>
    )
    act(() => row('one')().focus())
    expect(document.querySelector('[data-slot="tooltip-trigger"]')).toBeNull()
    allowed = true
    restPointerOn(row('one'))
    expect(document.querySelector('[data-slot="tooltip-trigger"]')).not.toBeNull()
    expect(document.activeElement).toBe(row('one')())
  })

  it('asks again on each hover, and a refusal leaves the wait of the next tooltip alone', () => {
    let allowed = true
    render(
      <TooltipProvider>
        <Row name="one" when={() => allowed} />
        <Row name="two" />
      </TooltipProvider>
    )
    restPointerOn(row('one'))
    wait(400)
    expect(states()).toEqual(['delayed-open'])
    takePointerOff(row('one')())
    wait(1000)
    expect(states()).toEqual([])

    allowed = false
    restPointerOn(row('one'))
    wait(1000)
    expect(states()).toEqual([])
    takePointerOff(row('one')())

    restPointerOn(row('two'))
    expect(states()).toEqual([])
    wait(400)
    expect(states()).toEqual(['delayed-open'])
  })

  it('forgets the move of a hover it refused once that hover is over', () => {
    let allowed = false
    render(
      <TooltipProvider>
        <Row name="one" when={() => allowed} />
      </TooltipProvider>
    )
    restPointerOn(row('one'))
    takePointerOff(row('one')())
    allowed = true
    scrollUnderPointer(row('one'))
    expect(document.querySelector('[data-slot="tooltip-trigger"]')).not.toBeNull()
    wait(1000)
    expect(states()).toEqual([])
  })

  it.each(['pointerout', 'pointercancel'])(
    'forgets the move that armed it when a %s comes before the trigger mounts again',
    (ending) => {
      render(
        <TooltipProvider>
          <Row name="one" />
        </TooltipProvider>
      )
      const before = row('one')()
      act(() => {
        for (const type of ['pointerover', 'pointermove', ending]) {
          before.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'mouse' }))
        }
      })
      expect(row('one')()).not.toBe(before)
      scrollUnderPointer(row('one'))
      wait(1000)
      expect(states()).toEqual([])
    }
  )

  it('stays shut when the pointer that armed it left unseen and scrolling brings it back', () => {
    render(
      <TooltipProvider>
        <Row name="one" />
      </TooltipProvider>
    )
    const at = (type: string, clientX: number): void => {
      act(() => {
        row('one')().dispatchEvent(
          new PointerEvent(type, { bubbles: true, pointerType: 'mouse', clientX })
        )
      })
    }
    const before = row('one')()
    act(() => {
      for (const type of ['pointerover', 'pointermove']) {
        before.dispatchEvent(
          new PointerEvent(type, { bubbles: true, pointerType: 'mouse', clientX: 10 })
        )
      }
    })
    expect(row('one')()).not.toBe(before)
    at('pointerover', 60)
    wait(1000)
    expect(states()).toEqual([])
  })

  it('makes up for the missed move without a second one for anything around or inside it', () => {
    const heard: string[] = []
    const hear = (who: string) => (): void => {
      heard.push(who)
    }
    render(
      <TooltipProvider>
        <div onPointerMove={hear('around')} onPointerMoveCapture={hear('around, first')}>
          <LazyTooltip content={<TooltipContent>About one</TooltipContent>}>
            <button type="button" onPointerMove={hear('trigger')}>
              one
            </button>
          </LazyTooltip>
        </div>
      </TooltipProvider>
    )
    restPointerOn(row('one'))
    wait(400)
    expect(states()).toEqual(['delayed-open'])
    expect(heard).toEqual(['around, first', 'trigger', 'around'])
  })
})
