import { expect, it } from 'vitest'
import { withoutPendingTableHead } from './pending-table-head'

it('holds a table back until its header row and the line under it are written', () => {
  const table = '| Name | Size |\n| --- | --- |\n| a | 1 |'
  const shown = Array.from({ length: table.length + 1 }, (_, end) =>
    withoutPendingTableHead(table.slice(0, end))
  )
  const headEnd = table.indexOf('\n| a')
  expect(new Set(shown.slice(0, headEnd + 1))).toEqual(new Set(['']))
  expect(shown[headEnd + 1]).toBe(`${table.slice(0, headEnd)}\n`)
  expect(shown.at(-1)).toBe(table)
})

it('keeps the words before a table, and pipes that start no table', () => {
  expect(withoutPendingTableHead('Sizes:\n| Name | Si')).toBe('Sizes:')
  expect(withoutPendingTableHead('| not a table\nbut two lines')).toBe(
    '| not a table\nbut two lines'
  )
  expect(withoutPendingTableHead('a | b')).toBe('a | b')
  expect(withoutPendingTableHead('```sh\n| pipe')).toBe('```sh\n| pipe')
})
