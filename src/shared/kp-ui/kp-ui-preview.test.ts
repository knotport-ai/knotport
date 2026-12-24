import { describe, expect, it } from 'vitest'
import { formatPlainTextPreview } from '../text/markdown-preview'

const BLOCK =
  '```kp-ui\n<State a={3} />\n<Heading level={1}>{a} left</Heading>\n<Text>More</Text>\n```'

describe('a reply with a visual, in a preview', () => {
  it('reads as its words, without the source of the visual', () => {
    expect(formatPlainTextPreview(`**Yes.** Here it is.\n\n${BLOCK}\n\nAnything else?`)).toBe(
      'Yes. Here it is. Anything else?'
    )
  })

  it('leaves out a visual that was cut short or flattened into one line', () => {
    expect(formatPlainTextPreview('Yes.\n\n```kp-ui\n<State a={3} />\n<Head')).toBe('Yes.')
    expect(formatPlainTextPreview('Yes. ```kp-ui <State a={3} /> <Text>x</Text> ``` Bye.')).toBe(
      'Yes. Bye.'
    )
  })

  it('reads as the first line of the visual when there are no other words', () => {
    expect(formatPlainTextPreview(BLOCK)).toBe('3 left')
  })

  it('keeps every other code block as it was', () => {
    expect(formatPlainTextPreview('Run\n```sh\nkp-ui --help\n```')).toBe('Run kp-ui --help')
  })
})
