// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { fitListToWholeRows } from './NativeChatPickerParts'

const ROW = 30

/** A list of 30px rows at the top of the window, measured the way the browser would. */
function listOf(rows: number, visibleHeight: number): HTMLElement {
  const list = document.createElement('div')
  Object.defineProperty(list, 'scrollHeight', { value: rows * ROW })
  Object.defineProperty(list, 'clientHeight', { value: visibleHeight })
  list.getBoundingClientRect = () => new DOMRect(0, 0, 372, visibleHeight)
  for (let index = 0; index < rows; index += 1) {
    const row = document.createElement('button')
    row.setAttribute('role', 'option')
    row.getBoundingClientRect = () => new DOMRect(0, index * ROW, 372, ROW)
    list.append(row)
  }
  return list
}

describe('fitListToWholeRows', () => {
  it('ends on a whole row with the next one only in the fade under it', () => {
    const list = listOf(12, 200)
    fitListToWholeRows(list, 200)
    // Rows end at 30, 60, ... 180; 180 leaves no room for the 26px fade, so the list stops after 150.
    expect(list.style.maxHeight).toBe('176px')
  })

  it('keeps the scroll where the wheel left it', () => {
    const list = listOf(12, 200)
    list.scrollTop = 154
    fitListToWholeRows(list, 200)
    expect(list.scrollTop).toBe(154)
  })

  it('keeps the whole height when every row fits', () => {
    const list = listOf(4, 200)
    Object.defineProperty(list, 'scrollHeight', { value: 120 })
    fitListToWholeRows(list, 200)
    expect(list.style.maxHeight).toBe('200px')
  })
})
