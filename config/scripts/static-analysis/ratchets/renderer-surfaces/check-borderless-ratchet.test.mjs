import { describe, expect, it } from 'vitest'
import { diffEntries } from '../../ratchet-baseline/ratchet-baseline.mjs'
import { addedAllowances, findings } from './check-borderless-ratchet.mjs'

const script = (source) => findings('Panel.tsx', source)
const css = (source) => findings('surface.css', source)

describe('borderless renderer ratchet', () => {
  it('checks class lists, variant branches, pseudo-elements and templates', () => {
    const source = [
      '<Badge className="rounded-full border border-input px-1" />',
      "cva('rounded-md', { variants: { size: { sm: 'before:border-2' } } })",
      "cn(selected && 'data-[state=open]:ring-1', 'after:inset-ring-2')",
      'const classes = `rounded-xl ${tone} dark:ring-[1.5px]`'
    ]
    expect(source.map((line) => script(line).length)).toEqual([1, 1, 2, 1])
  })
  it('finds inline and CSS strokes including zero-blur spread shadows', () => {
    expect(
      script('<div style={{borderWidth: 1, boxShadow: "inset 0 0 0 1px red"}} />')
    ).toHaveLength(2)
    expect(script("cn('shadow-[0_0_0_1px_var(--ring)]')")).toHaveLength(1)
    expect(
      css('.chip::before { border: 1px solid red; box-shadow: inset 0px 0px 0px .5px red }')
    ).toHaveLength(2)
    expect(css('.panel { @apply rounded-xl ring-1; outline: solid 1px }')).toHaveLength(2)
  })
  it('keeps structural lines, status marks, real shadows and access affordances', () => {
    expect(
      script(
        "cn('border-b border-border focus-visible:after:ring-2 focus-within:border forced-colors:border')"
      )
    ).toEqual([])
    expect(script('<span className="size-2 rounded-full ring-2 ring-card" />')).toEqual([])
    expect(script('<Button variant="outline" />')).toEqual([])
    expect(
      css(`
     .list {border-width: 1px 0; border-bottom: 1px solid red; box-shadow: 0 3px 9px #000}
     .card:focus-visible {outline: 2px solid}
     :is(button, select):focus-visible {outline: 2px solid}
     .status-dot {border: 2px solid}
     @media (forced-colors: active) { .one {border: 1px solid} .two {outline: 1px solid} }
   `)
    ).toEqual([])
  })
  it('still checks a persistent selector alongside one used only for focus', () => {
    expect(css('.card, .button:focus-visible { outline: 2px solid }')).toHaveLength(1)
  })
  it('rejects growing a baseline in the same patch as a new border', () => {
    const old = 'a.tsx border 1234'
    const next = 'b.tsx ring-1 5678'
    expect(addedAllowances(old, next)).toEqual([next])
    expect(addedAllowances(old, '# removed')).toEqual([])
  })
  it('checks template style prefixes and permits individual structural edges', () => {
    expect(
      script('const style = {border: `1px solid ${color}`, borderTop: "1px solid"}')
    ).toHaveLength(1)
  })
  it('does not trade a fixed violation for a different or duplicate one in the same file', () => {
    const value = "cn('rounded-full border')"
    const baseline = script(value)
    expect(diffEntries(script(`${value};${value}`), baseline).added).toHaveLength(1)
    const change = diffEntries(script("cn('rounded-lg border')"), baseline)
    expect(change.added).toHaveLength(1)
    expect(change.stale).toEqual(baseline)
    expect(script(`\n\n${value}`)).toEqual(baseline)
  })
})
