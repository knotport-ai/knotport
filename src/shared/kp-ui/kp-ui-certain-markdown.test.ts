import { describe, expect, it } from 'vitest'
import { compileKpUiBlock } from './compiler/kp-ui-block-compiler'
import { KP_UI_ENGLISH_MARKDOWN_WORDS } from './document/kp-ui-markdown'
import { kpUiToCertainMarkdown } from './kp-ui-certain-markdown'
import { KpUiMessageState } from './kp-ui-state'

/** The Markdown of the last source, with what they all hold. */
function certain(sources: readonly string[], { whole = true, set = {} } = {}): string | null {
  const blocks = sources.map((source) => compileKpUiBlock(source))
  const state = new KpUiMessageState()
  blocks.forEach((block, index) => state.declare(index, block.state))
  state.set(set)
  return kpUiToCertainMarkdown(
    blocks.at(-1)!.root,
    state.getReading(),
    KP_UI_ENGLISH_MARKDOWN_WORDS,
    whole
  )
}

const COST = '<Text>{(plan == "team" ? 24 : 12) * 12}</Text>'

describe('Markdown that rests on nothing unknown', () => {
  it('is null while a name it reads has no value from any block', () => {
    expect(certain([COST])).toBeNull()
    expect(certain(['<State plan="team" />', COST])).toBe('288')
    expect(certain([COST], { set: { plan: 'team' } })).toBe('288')
    // A cell that was given nothing is known to be empty.
    expect(certain(['<State plan=null />', COST])).toBe('144')
  })

  it.each([
    ['a formula of its own', '<State total={price * 2} /><Text>{total ?? 0}</Text>'],
    ['a formula with arguments', '<Text>{withTax(10) ?? 10}</Text>'],
    ['a condition', '<If test={open}><Text>A</Text></If><Text>B</Text>'],
    ['what hides it', '<Text when={open == true}>A</Text><Text>B</Text>'],
    ['a table cell', '<Table>\n| Cost |\n| --- |\n| {price ?? 0} |\n</Table>'],
    ['a value named as a function is', '<Text>{count == 2 ? 288 : 144}</Text>'],
    ['a list', '<Each of={rows}><Text>{item}</Text></Each><Text>B</Text>'],
    ['an item of a list', '<Each of={[1, 2]}><Text>{item * (rate ?? 1)}</Text></Each>'],
    ['a control', '<ChoiceGroup label={title ?? "Pick"} options="a,b" bind="p" />']
  ])('is null when the name is in %s', (_, source) => {
    expect(certain([source])).toBeNull()
  })

  it('takes constants, functions and the names of a list as known', () => {
    expect(certain(['<Text>{floor(PI)}</Text>'])).toBe('3')
    expect(certain(['<Text>{sum(map([1, 2], x => x * 2))}</Text>'])).toBe('6')
    expect(certain(['<Each of={[3, 4]}><Text>{i}: {item}</Text></Each>'])).toBe('0: 3\n\n1: 4')
    expect(certain(['<State twice={x => x * 2} />', '<Text>{twice(4)}</Text>'])).toBe('8')
    expect(certain(['<State count=2 />', '<Text>{count == 2 ? 288 : 144}</Text>'])).toBe('288')
  })

  it('takes its own untouched control for empty only when every block is known', () => {
    const source =
      '<ChoiceGroup bind="t" multiple options="a,b" /><Text>{t ? "Some" : "None"}</Text>'
    expect(certain([source])).toBe('1. a\n2. b\n\nNone')
    expect(certain([source], { whole: false })).toBeNull()
    expect(certain([source], { whole: false, set: { t: ['a'] } })).toBe('1. **a**\n2. b\n\nSome')
  })

  it('looks for every name again, though the message has been read before', () => {
    const state = new KpUiMessageState()
    const { root, state: cells } = compileKpUiBlock(
      '<State total={(price ?? 0) * 2} /><Text>{total}</Text>'
    )
    state.declare(0, cells)
    const reading = state.getReading()
    expect(reading.get('total')).toBe(0)
    for (let pass = 0; pass < 2; pass += 1) {
      expect(kpUiToCertainMarkdown(root, reading, KP_UI_ENGLISH_MARKDOWN_WORDS, true)).toBeNull()
    }
  })
})
