// @vitest-environment happy-dom
import { useRef } from 'react'
import { cleanup, render, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { useRememberedRowCount, useRememberedRowShapes } from './use-remembered-row-count'

beforeEach(() => window.localStorage.clear())
afterEach(cleanup)

it('answers with what the last launch saw, and learns the next one only from loaded rows', () => {
  const visit = (loaded: boolean, rows: number) =>
    renderHook(() => useRememberedRowCount('devices', loaded, rows)).result.current
  expect(visit(false, 0)).toBeNull()
  expect(visit(true, 4)).toBeNull()
  expect(visit(false, 0)).toBe(4)
  expect(visit(true, 0)).toBe(4)
  expect(visit(false, 0)).toBe(0)
})

function Rows({
  shapes,
  onRemembered
}: {
  shapes: number[] | null
  onRemembered: (remembered: number[] | null) => void
}): React.JSX.Element {
  const rows = useRef<HTMLDivElement>(null)
  onRemembered(
    useRememberedRowShapes('agents', shapes !== null, shapes?.length ?? 0, rows, (row) =>
      Number(row.textContent)
    )
  )
  return (
    <div ref={rows}>
      {shapes?.map((shape) => (
        <p key={shape}>{shape}</p>
      ))}
      <span>not a row</span>
    </div>
  )
}

it('remembers each row by its own measure, in order', () => {
  let remembered: number[] | null = null
  const visit = (shapes: number[] | null) => {
    render(<Rows shapes={shapes} onRemembered={(next) => (remembered = next)} />).unmount()
    return remembered
  }
  expect(visit(null)).toBeNull()
  visit([64, 182, 65])
  expect(visit(null)).toEqual([64, 182, 65])
  visit([])
  expect(visit(null)).toEqual([])
})

it('ignores a stored value it cannot use', () => {
  window.localStorage.setItem('knotport.settings.rowShapes', '{"agents":["tall"]}')
  let remembered: number[] | null = [1]
  render(<Rows shapes={null} onRemembered={(next) => (remembered = next)} />)
  expect(remembered).toBeNull()
})
