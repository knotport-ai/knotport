import { expect, it } from 'vitest'
import { chatBubbleShapeClass } from './chat-bubble-shape'

const shape = (side: 'own' | 'peer', startsGroup: boolean, continuesGroup: boolean): string[] =>
  chatBubbleShapeClass(side, { startsGroup, continuesGroup })
    .split(' ')
    .filter((name) => name.startsWith('rounded'))

it('tightens only the corners between bubbles, on the side of the speaker', () => {
  expect(shape('own', true, false)).toEqual(['rounded-[18px]'])
  expect(shape('own', true, true)).toEqual(['rounded-[18px]', 'rounded-br-[6px]'])
  expect(shape('own', false, true)).toEqual([
    'rounded-[18px]',
    'rounded-tr-[6px]',
    'rounded-br-[6px]'
  ])
  expect(shape('own', false, false)).toEqual(['rounded-[18px]', 'rounded-tr-[6px]'])
  expect(shape('peer', false, true)).toEqual([
    'rounded-[18px]',
    'rounded-tl-[6px]',
    'rounded-bl-[6px]'
  ])
})
