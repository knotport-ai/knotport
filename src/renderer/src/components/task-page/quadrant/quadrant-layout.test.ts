import { expect, it } from 'vitest'
import { edgeCurve, packPages, relatedChain, relaxNodes, type NodeBox } from './quadrant-layout'

it('keeps related tasks on one page and fills pages in order of each group', () => {
  const rows = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(
    (key): { key: string; related: string[] } => ({
      key,
      related: []
    })
  )
  rows[0].related = ['f']
  rows[5].related = ['g']
  rows[2].related = ['d']
  const pages = packPages(
    rows,
    3,
    (row) => row.key,
    (row) => row.related
  )
  expect(pages.map((page) => page.map((row) => row.key))).toEqual([
    ['a', 'f', 'g'],
    ['b', 'c', 'd'],
    ['e']
  ])
  // A group larger than a page splits in order instead of disappearing.
  const chain = rows.map((row, i) => ({ ...row, related: i ? [rows[i - 1].key] : [] }))
  expect(
    packPages(
      chain,
      3,
      (row) => row.key,
      (row) => row.related
    ).map((p) => p.length)
  ).toEqual([3, 3, 1])
})

it('spaces overlapping pills inside their own quadrant and leaves a dragged pill in place', () => {
  const pill = (key: string, x: number, y: number, fixed = false): NodeBox => ({
    key,
    x,
    y,
    width: 180,
    height: 32,
    fixed
  })
  const nodes = [pill('a', 700, 100), pill('b', 705, 104), pill('c', 702, 98, true)]
  const placed = relaxNodes(nodes, 1000, 600)
  expect(placed.get('c')).toEqual({ x: 702, y: 98 })
  const boxes = nodes.map((node) => ({ ...node, ...placed.get(node.key)! }))
  for (const [i, a] of boxes.entries()) {
    for (const b of boxes.slice(i + 1)) {
      const apart =
        Math.abs(a.x - b.x) >= (a.width + b.width) / 2 || Math.abs(a.y - b.y) >= a.height
      expect(apart).toBe(true)
    }
    // Every pill stays in the north-east quadrant it was placed in.
    expect(a.x - a.width / 2).toBeGreaterThan(500)
    expect(a.y + a.height / 2).toBeLessThan(300)
  }
})

it('draws curves from facing pill sides and highlights a chain through prerequisites', () => {
  const from: NodeBox = { key: 'a', x: 100, y: 100, width: 120, height: 32 }
  const to: NodeBox = { key: 'b', x: 500, y: 140, width: 160, height: 32 }
  const curve = edgeCurve(from, to, 3)
  expect(curve.d.startsWith('M160 100 C')).toBe(true)
  expect(curve.d.endsWith(' 417 140')).toBe(true)
  const above: NodeBox = { ...to, x: 110, y: 400 }
  expect(edgeCurve(from, above).d.startsWith('M100 116 C')).toBe(true)
  const edges = [
    { from: 'a', to: 'b' },
    { from: 'b', to: 'c' },
    { from: 'x', to: 'y' },
    { from: 'c', to: 'z', conflict: 'workspace' },
    { from: 'z', to: 'w', conflict: 'workspace' }
  ]
  expect([...relatedChain('b', edges)].sort()).toEqual(['a', 'b', 'c'])
  expect([...relatedChain('c', edges)].sort()).toEqual(['a', 'b', 'c', 'z'])
})
