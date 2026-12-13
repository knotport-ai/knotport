// @vitest-environment happy-dom
import { render, fireEvent } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { TomorrowAvatar } from './TomorrowAvatar'
import { CHIEF_OF_STAFF_AVATAR_STATES } from './chief-of-staff-avatar'

describe('TomorrowAvatar (Dawn Puff pure SVG)', () => {
  it.each(CHIEF_OF_STAFF_AVATAR_STATES)(
    'renders crisp Dawn Puff SVG with %s reactive state class and open-bottom contour',
    (state) => {
      const { container } = render(<TomorrowAvatar state={state} className="size-8" />)
      const root = container.querySelector<HTMLElement>('[data-tomorrow-avatar]')
      expect(root).not.toBeNull()
      expect(root!.dataset.tomorrowState).toBe(state)
      expect(root!.className).toContain('tomorrow-avatar')
      expect(root!.className).toContain(`tomorrow-avatar--${state}`)
      expect(root!.className).toContain('overflow-hidden')

      const svg = root!.querySelector('svg')
      expect(svg).not.toBeNull()
      expect(svg!.getAttribute('viewBox')).toBe('0 0 100 100')

      // Verify key animated layers exist
      expect(svg!.querySelector('.tomorrow-body')).not.toBeNull()
      expect(svg!.querySelector('.tomorrow-motif')).not.toBeNull()
      expect(svg!.querySelector('.tomorrow-halo')).not.toBeNull()
      expect(svg!.querySelector('.tomorrow-beacon')).not.toBeNull()
      expect(svg!.querySelector('.tomorrow-gaze')).not.toBeNull()
      expect(svg!.querySelector('.tomorrow-eyes-norm')).not.toBeNull()
      expect(svg!.querySelector('.tomorrow-eyes-happy')).not.toBeNull()
      expect(svg!.querySelector('.tomorrow-radar')).not.toBeNull()
      expect(svg!.querySelector('.tomorrow-spark')).not.toBeNull()

      // Verify seamless open-bottom outer stroke (no closing Z at bottom edge)
      const strokePath = svg!.querySelector('.tomorrow-cloud-outline')
      expect(strokePath).not.toBeNull()
      const d = strokePath!.getAttribute('d') ?? ''
      expect(d).toContain('L78 128')
      expect(d.endsWith('Z')).toBe(false)
    }
  )

  it('tracks pointer gaze on desktop sizes and resets on leave, except while working', () => {
    const { container, rerender } = render(<TomorrowAvatar state="idle" className="size-8" />)
    const root = container.querySelector<HTMLElement>('[data-tomorrow-avatar]')!
    root.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        width: 32,
        height: 32,
        right: 32,
        bottom: 32,
        x: 0,
        y: 0,
        toJSON: () => ({})
      }) as DOMRect

    fireEvent.pointerMove(root, { clientX: 32, clientY: 0 })
    expect(root.style.getPropertyValue('--tomorrow-gaze-x')).toBe('2.8px')
    expect(root.style.getPropertyValue('--tomorrow-gaze-y')).toBe('-2px')

    fireEvent.pointerLeave(root)
    expect(root.style.getPropertyValue('--tomorrow-gaze-x')).toBe('0px')
    expect(root.style.getPropertyValue('--tomorrow-gaze-y')).toBe('0px')

    // While working, pointer gaze stays locked to 0 so the scanning animation controls eyes.
    rerender(<TomorrowAvatar state="working" className="size-8" />)
    fireEvent.pointerMove(root, { clientX: 32, clientY: 32 })
    expect(root.style.getPropertyValue('--tomorrow-gaze-x')).toBe('0px')
    expect(root.style.getPropertyValue('--tomorrow-gaze-y')).toBe('0px')
  })
})
