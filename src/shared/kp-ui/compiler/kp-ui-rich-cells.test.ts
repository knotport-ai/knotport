import { describe, expect, it } from 'vitest'
import { parseKpUiBlock } from '../document/kp-ui-block-validation'
import { readKpUiRows } from '../document/kp-ui-data-series'
import { isKpUiElement, type KpUiElementNode, type KpUiNode } from '../document/kp-ui-document'
import { kpUiToMarkdown } from '../document/kp-ui-markdown'
import { readKpUiPlaces } from '../document/kp-ui-places'
import { KpUiMessageState } from '../kp-ui-state'
import { compileKpUiBlock, KpUiBlockCompiler } from './kp-ui-block-compiler'

function find(node: KpUiNode, type: string): KpUiElementNode | null {
  if (!isKpUiElement(node)) {
    return null
  }
  if (node.t === type) {
    return node
  }
  for (const child of node.c ?? []) {
    const found = find(child, type)
    if (found) {
      return found
    }
  }
  return null
}

function scopeOf(source: string) {
  const block = compileKpUiBlock(source)
  const state = new KpUiMessageState()
  state.declare(0, block.state)
  return { block, scope: state.getReading() }
}

describe('a Badge or a Meter in a table cell', () => {
  const source = [
    '<State done={3} />',
    '<Table>',
    '| Step | State | Progress |',
    '| --- | --- | --- |',
    '| Build | <Badge tone="success">Done</Badge> | <Meter value={done} max={5} /> |',
    '| Ship | <Tag tone={done > 4 ? "success" : "warning"}>{done} of 5</Tag> | 1 < 2 |',
    '</Table>'
  ].join('\n')

  it('keeps its props and words in the cell, and leaves any other < as text', () => {
    const table = find(compileKpUiBlock(source).root, 'Table')
    expect(table?.g?.rows[0]?.[1]).toEqual([{ el: 'Badge', p: { tone: 'success' }, s: ['Done'] }])
    expect(table?.g?.rows[0]?.[2]).toEqual([
      { el: 'Meter', p: { value: { $: ['id', 'done'] }, max: 5 } }
    ])
    expect(table?.g?.rows[1]?.[2]).toBe('1 < 2')
  })

  it('survives the trip to another device, and reads as words in Markdown', () => {
    const { block, scope } = scopeOf(source)
    expect(parseKpUiBlock(JSON.parse(JSON.stringify(block)))).toEqual(block)
    const text = kpUiToMarkdown(block.root, scope)
    expect(text).toContain('`Done`')
    expect(text).toContain('3/5')
    expect(text).toContain('`3 of 5`')
    const table = find(block.root, 'Table')
    expect(table && readKpUiRows(table, scope).rows).toHaveLength(2)
  })
})

describe('working out a prop while compiling', () => {
  it('never works out a call to one of the block’s own formulas', () => {
    const source =
      '<Let fit={(o) => o > 2} /><Badge tone={fit(5) ? "success" : "warning"}>A</Badge>'
    expect(find(compileKpUiBlock(source).root, 'Badge')?.p?.tone).toEqual({
      $: ['cond', ['call', 'fit', [['lit', 5]]], ['lit', 'success'], ['lit', 'warning']]
    })
  })

  it('still works out what only calls built-in functions', () => {
    expect(find(compileKpUiBlock('<Meter value={max(2, 3)} />').root, 'Meter')?.p?.value).toBe(3)
  })
})

describe('what the compiler leaves out', () => {
  it('names unknown tags and dropped props for a checker', () => {
    const compiler = new KpUiBlockCompiler()
    compiler.push('<Marquee>Hi</Marquee><Text colour="red">A</Text><State x={1} on-click="y" />')
    compiler.end()
    expect(compiler.notes).toEqual([
      { kind: 'unknown-tag', name: 'Marquee' },
      { kind: 'dropped-prop', tag: 'Text', prop: 'colour' },
      { kind: 'dropped-prop', tag: 'State', prop: 'on-click' }
    ])
  })

  it('maps older names to the new controls', () => {
    const block = compileKpUiBlock(
      '<Dropdown bind="a" options={[1, 2]} /><Countdown seconds={60} /><Gallery><Text>A</Text></Gallery><Photo query="Eiffel Tower" src="https://example.test/a.jpg" />'
    )
    expect(block.root.c?.map((node) => node.t)).toEqual([
      'Select',
      'Timer',
      'Carousel',
      'SearchImage'
    ])
    expect(find(block.root, 'SearchImage')?.p).toEqual({ query: 'Eiffel Tower' })
  })
})

describe('the stops of a Map', () => {
  it('reads markers through Each and If, then the markers prop, with unique ids', () => {
    const { block, scope } = scopeOf(
      [
        "<Let stops={[{ id: 'a', lat: 48.86, lng: 2.33, name: 'Louvre' }, { id: 'b', lat: 95, lng: 0 }]} />",
        '<Map bind="pick" markers={[{ id: "a", lat: 48.85, lon: 2.35, label: "Again", category: "Food" }]}>',
        '<Each of={stops} as="s"><MapMarker id={s.id} lat={s.lat} lng={s.lng} label={s.name} /></Each>',
        '<If test={false}><MapMarker id="hidden" lat={1} lng={1} /></If>',
        '</Map>'
      ].join('')
    )
    const map = find(block.root, 'Map')
    const places = map ? readKpUiPlaces(map, scope) : []
    expect(places.map(({ id, value, label, category }) => [id, value, label, category])).toEqual([
      ['a', 'a', 'Louvre', null],
      ['a#1', 'a', 'Again', 'food']
    ])
  })

  it('declares what the new controls start with', () => {
    const { scope } = scopeOf(
      '<Checkbox bind="ok" /><Input bind="n" type="number" min={4} /><Input bind="t" /><Timer bind="run" seconds={9} /><Select bind="s" options={["x", "y"]} />'
    )
    expect(['ok', 'n', 't', 'run', 's'].map((name) => scope.get(name))).toEqual([
      false,
      4,
      '',
      'idle',
      'x'
    ])
  })
})
