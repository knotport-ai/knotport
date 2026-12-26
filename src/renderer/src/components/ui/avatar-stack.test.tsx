// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

import { AvatarStack } from './avatar-stack'

const people = ['ada', 'grace', 'linus', 'margaret']

function avatars(names: readonly string[]): React.ReactElement[] {
  return names.map((name) => <span key={name} data-testid="avatar" />)
}

afterEach(cleanup)

describe('AvatarStack', () => {
  it('renders nothing without people', () => {
    const { container } = render(<AvatarStack avatars={[]} names={[]} />)
    expect(container.firstChild).toBeNull()
  })

  it('shows the first faces, folds the rest into a count and names everyone', () => {
    const { container } = render(<AvatarStack avatars={avatars(people)} names={people} />)
    const stack = container.querySelector('[data-slot="avatar-stack"]')
    expect(stack?.tagName).toBe('SPAN')
    expect(screen.getAllByTestId('avatar')).toHaveLength(3)
    expect(stack?.textContent).toBe('+1ada, grace, linus, margaret')
  })

  it('takes focus on its own when asked', () => {
    render(
      <AvatarStack focusable avatars={avatars(people.slice(0, 2))} names={people.slice(0, 2)} />
    )
    const button = screen.getByRole('button', { name: 'ada, grace' })
    expect(button.getAttribute('data-slot')).toBe('avatar-stack')
  })
})
