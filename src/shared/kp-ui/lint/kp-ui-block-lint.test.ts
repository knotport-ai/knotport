import { describe, expect, it } from 'vitest'
import { lintKpUiBlock } from './kp-ui-block-lint'

function codes(source: string): string[] {
  return lintKpUiBlock(source).issues.map((issue) => `${issue.code}:${issue.detail}`)
}

describe('checking a kp-ui block', () => {
  it('passes a block that uses only what the catalog has', () => {
    const report = lintKpUiBlock(
      [
        '<State tea="green" cups={2} />',
        "<Let teas={[{ id: 'green', caf: 30 }, { id: 'black', caf: 50 }]} now={find(teas, t => t.id == tea)} />",
        '<Heading level={1}>{cups * now.caf} mg</Heading>',
        '<Each of={teas} as="t"><Press set={{ tea: t.id }} on={tea == t.id}>{t.id}</Press></Each>',
        '<Slider label="Cups" bind="cups" min={1} max={8} />'
      ].join('\n')
    )
    expect(report.issues).toEqual([])
    expect(report.tags).toEqual(['Each', 'Heading', 'Press', 'Slider'])
    expect(report.functions).toEqual(['find'])
  })

  it('names unknown tags and props it had to leave out', () => {
    expect(codes('<Blink>Hi</Blink><Text colour="red">A</Text>')).toEqual([
      'unknown-tag:Blink',
      'dropped-prop:Text.colour'
    ])
  })

  it('names functions that do not exist, and list functions without a lambda', () => {
    expect(codes('<State xs={[1, 2]} /><Text>{shuffle(xs)} {map(xs)}</Text>')).toEqual([
      'unknown-function:shuffle',
      'missing-lambda:map'
    ])
  })

  it('accepts a formula cell called like a function', () => {
    expect(codes('<Let cost={(n, p) => n * p} /><Text>{cost(3, 4)}</Text>')).toEqual([])
  })

  it('finds an expression in text that does not parse, but not in a Diff', () => {
    expect(codes('<Text>{1 +}</Text><Diff file="a.ts">+ const a = {b: }</Diff>')).toEqual([
      'syntax:1 +'
    ])
  })

  it('refuses keys that reach a prototype', () => {
    expect(codes("<State a={{ x: 1 }} /><Text>{a.constructor} {a['__proto__']}</Text>")).toEqual([
      'syntax:a.constructor',
      'unsafe-key:__proto__'
    ])
  })

  it('warns about names nothing declares', () => {
    expect(codes('<Text>{total + 1}</Text>')).toEqual(['unknown-name:total'])
  })

  it('checks the values a block starts with', () => {
    expect(
      codes(
        [
          '<State n={2} />',
          '<Each of={n}>x</Each>',
          '<SearchImage query="https://example.test/a.jpg" />',
          '<Map><MapMarker id="a" lat={95} lng={10} /></Map>'
        ].join('')
      )
    ).toEqual([
      'not-a-list:Each.of',
      'photo-query:SearchImage.query',
      'map-without-stops:Map',
      'marker-place:a'
    ])
  })

  it('warns about a formula that starts empty, as a find that misses', () => {
    expect(codes('<State pick="x" /><Let now={find([1, 2], v => v == pick)} />')).toEqual([
      'empty-formula:now'
    ])
  })

  it('reports tags left open', () => {
    expect(codes('<Stack><Text>A</Stack>')).toEqual(['unclosed-tag:1'])
  })
})
