// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { NativeChatStatusLabel, splitStatusLabel } from './NativeChatStatusLabel'

afterEach(cleanup)

const label = (text: string, duration: string, settled = false): React.JSX.Element => (
  <NativeChatStatusLabel label={text} duration={duration} settled={settled} />
)
const moved = (root: HTMLElement, kind: 'digit' | 'word'): [string | null, string | null][] =>
  [...root.querySelectorAll(`.native-chat-status-${kind}`)].map((cell) => [
    cell.getAttribute('data-was'),
    cell.textContent
  ])

describe('splitStatusLabel', () => {
  it('finds the clock wherever the language puts it', () => {
    expect(splitStatusLabel('Working for 9s', '9s')).toEqual({
      before: 'Working for ',
      duration: '9s',
      after: ''
    })
    expect(splitStatusLabel('9s elapsed', '9s').after).toBe(' elapsed')
    expect(splitStatusLabel('Sending', '9s')).toEqual({
      before: 'Sending',
      duration: '',
      after: ''
    })
  })
})

describe('NativeChatStatusLabel', () => {
  it('shows its first label still', () => {
    const { container } = render(label('Working for 41s', '41s'))
    expect(container.textContent).toBe('Working for 41s')
    expect(moved(container, 'digit')).toEqual([])
  })

  it('rolls only the digit that changed and never doubles the text', () => {
    const { container, rerender } = render(label('Working for 41s', '41s'))
    rerender(label('Working for 42s', '42s'))
    expect(moved(container, 'digit')).toEqual([['1', '2']])
    expect(moved(container, 'word')).toEqual([])
    expect(container.textContent).toBe('Working for 42s')
  })

  it('lines digits up from the right when the clock grows', () => {
    const { container, rerender } = render(label('Working for 9s', '9s'))
    rerender(label('Working for 10s', '10s'))
    expect(moved(container, 'digit')).toEqual([
      ['', '1'],
      ['9', '0']
    ])
  })

  it('swaps only the word that changed when the turn settles', () => {
    const { container, rerender } = render(label('Working for 42s', '42s'))
    rerender(label('Worked for 42s', '42s', true))
    expect(moved(container, 'word')).toEqual([['Working', 'Worked']])
    expect(moved(container, 'digit')).toEqual([])
    expect(container.textContent).toBe('Worked for 42s')
  })

  it('does not animate a correction after the turn settled', () => {
    const { container, rerender } = render(label('Worked for 42s', '42s', true))
    rerender(label('Worked for 45s', '45s', true))
    expect(container.querySelector('[data-was]')).toBeNull()
    expect(container.textContent).toBe('Worked for 45s')
  })
})
