import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { KpUiBlockCompiler } from '../../shared/kp-ui/compiler/kp-ui-block-compiler'
import { resolveKpUiTag } from '../../shared/kp-ui/document/kp-ui-catalog'
import { parseKpUiSubmission } from '../../shared/kp-ui/kp-ui-submission'
import { main } from '../index'

async function servedReference(): Promise<string> {
  const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true)
  const exitCode = process.exitCode
  try {
    await main(['skills', 'get', 'knotport-cli', '--reference', 'kp-ui'])
    return stdout.mock.calls.map(([chunk]) => String(chunk)).join('')
  } finally {
    stdout.mockRestore()
    process.exitCode = exitCode
  }
}

describe('the bundled kp-ui reference', () => {
  let guide = ''
  beforeAll(async () => {
    guide = await servedReference()
  })

  it('is served whole from the bundle, which needs no file beside the app', () => {
    const source = readFileSync(
      resolve(__dirname, '../../../skill-guides/knotport-cli/references/kp-ui.md'),
      'utf8'
    ).replace(/\r\n/g, '\n')
    expect(guide).toBe(source)
  })

  it('is written in English and names no site or account', () => {
    // Greek and sub- or superscript letters are the only ones besides English: they show formulas.
    const letters = [...guide.matchAll(/\p{L}/gu)].map(([letter]) => letter)
    expect(letters.filter((letter) => !/[A-Za-zθₓ]/.test(letter))).toEqual([])
    expect(guide).not.toMatch(/https?:|www\.|(?<!\w)@\w/)
  })

  it('has examples that compile without a single dropped tag or prop', () => {
    const examples = [...guide.matchAll(/^```kp-ui\n([\s\S]+?)\n```$/gm)].map(([, block]) => block!)
    expect(examples).toHaveLength(2)
    for (const example of examples) {
      const compiler = new KpUiBlockCompiler()
      compiler.push(example)
      compiler.end()
      expect(compiler.issues).toEqual({ droppedProps: 0, unknownTags: 0, impliedClosings: 0 })
      expect(compiler.snapshot().root.degraded).toBeUndefined()
    }
  })

  it('teaches only tags the chat can draw', () => {
    const tags = new Set([...guide.matchAll(/<([A-Z][A-Za-z]*)/g)].map(([, tag]) => tag!))
    expect(tags.size).toBeGreaterThan(30)
    expect([...tags].filter((tag) => !resolveKpUiTag(tag))).toEqual(['State', 'Let'])
  })

  it('shows the message a pressed button really sends', () => {
    const [message] = /<kp-ui-submit .+?<\/kp-ui-submit>/.exec(guide) ?? []
    expect(parseKpUiSubmission(message ?? '')).toMatchObject({
      action: 'choose_plan',
      label: 'Use this',
      values: { plan: 'team' }
    })
  })
})
