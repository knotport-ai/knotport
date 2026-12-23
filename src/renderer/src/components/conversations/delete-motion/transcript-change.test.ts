// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { renewedItems, transcriptChange } from './transcript-change'
import { messageIdsOf, transcriptColumn, transcriptItems } from './transcript-rows'

const row = (id: string): string => `<div data-native-chat-message-id="${id}">${id}</div>`
const open = (...ids: string[]): string =>
  `<div data-message-burst="${ids.length}">${ids.map(row).join('')}</div>`
const folded = (...ids: string[]): string =>
  `<div data-message-burst="${ids.length}"><div data-burst-merged="">${ids
    .map((id) => `<span data-native-chat-message-id="${id}"></span>`)
    .join('')}</div></div>`

function items(html: string): HTMLElement[] {
  document.body.innerHTML = `<div data-native-chat-transcript-column="">${html}</div>`
  return transcriptItems(transcriptColumn(document.body)!)
}
const captured = (html: string) => items(html).map((item) => ({ item, ids: messageIdsOf(item) }))

afterEach(() => {
  document.body.innerHTML = ''
})

describe('the rows of a burst', () => {
  it('are separate while it is open and one while it is folded or moving', () => {
    expect(items(row('a') + open('b', 'c')).map(messageIdsOf)).toEqual([['a'], ['b'], ['c']])
    expect(items(row('a') + folded('b', 'c', 'd')).map(messageIdsOf)).toEqual([
      ['a'],
      ['b', 'c', 'd']
    ])
    const moving = open('b', 'c').replace('<div ', '<div style="height: 40px" ')
    expect(items(moving).map(messageIdsOf)).toEqual([['b', 'c']])
  })
})

describe('renewedItems', () => {
  it('finds rows rebuilt under another burst by their message', () => {
    const before = captured(open('a', 'b', 'c'))
    const now = items(open('b', 'c'))
    expect([...renewedItems(before, now)]).toEqual([
      [before[2]!.item, now[1]],
      [before[1]!.item, now[0]]
    ])
  })

  it('lets the lowest row stand for a bubble that opened', () => {
    const before = captured(folded('a', 'b', 'c'))
    const now = items(open('b', 'c'))
    expect([...renewedItems(before, now)]).toEqual([[before[0]!.item, now[1]]])
  })
})

describe('transcriptChange', () => {
  it('tells an exit, a return and new content apart', () => {
    const none = new Set<string>()
    expect(transcriptChange(['a', 'b'], ['a'], none)?.kind).toBe('exit')
    expect(transcriptChange(['a'], ['a', 'b'], new Set(['b']))?.kind).toBe('restore')
    expect(transcriptChange(['a'], ['a', 'b'], none)).toBeNull()
    expect(transcriptChange(['a', 'b'], ['x'], none)).toBeNull()
  })
})
