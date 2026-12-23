import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import type { Root, Table } from 'mdast'
import { expect, it } from 'vitest'
import { remarkNumericTableColumns } from './remark-numeric-table-columns'

function align(markdown: string): Table['align'] {
  const processor = unified().use(remarkParse).use(remarkGfm).use(remarkNumericTableColumns)
  const tree: Root = processor.parse(markdown)
  processor.runSync(tree)
  return tree.children.find((node): node is Table => node.type === 'table')?.align
}

it('right-aligns columns of numbers, with units and gaps, and leaves words alone', () => {
  expect(
    align('| Step | Time | Share |\n|---|---|---|\n| Build | 12.4 s | 38% |\n| Test | — | 1,204 |')
  ).toEqual([null, 'right', 'right'])
})

it('keeps the alignment the author wrote', () => {
  expect(align('| A | B |\n|:--|:-:|\n| 1 | 2 |')).toEqual(['left', 'center'])
})

it('does not call an empty or mixed column numeric', () => {
  expect(align('| A | B |\n|---|---|\n| — | 12 |\n|  | later |')).toEqual([null, null])
})
