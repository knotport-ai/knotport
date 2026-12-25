import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { compileKpUiBlock } from '../compiler/kp-ui-block-compiler'
import { KP_UI_TAG_NAMES } from '../document/kp-ui-catalog'
import { kpUiToMarkdown } from '../document/kp-ui-markdown'
import { KP_UI_FUNCTIONS } from '../expression/kp-ui-expression-functions'
import { KP_UI_LIST_FUNCTION_NAMES } from '../expression/kp-ui-list-functions'
import { KpUiMessageState } from '../kp-ui-state'
import { lintKpUiBlock } from '../lint/kp-ui-block-lint'
import {
  extractKpUiBlocks,
  failedKpUiBenchmarkChecks,
  readKpUiBenchmarkPrompts,
  scoreKpUiBenchmarkAnswer
} from './kp-ui-benchmark-score'

const here = import.meta.dirname
const manifest: unknown = JSON.parse(
  readFileSync(join(here, 'kp-ui-benchmark-prompts.json'), 'utf8')
)
const prompts = readKpUiBenchmarkPrompts(manifest)
const fixtureOf = (id: string): string =>
  readFileSync(join(here, 'fixtures', `${id}.kp-ui`), 'utf8')
const reply = (id: string): string => `Here it is.\n\n\`\`\`kp-ui\n${fixtureOf(id)}\`\`\`\n`

describe('the kp-ui benchmark', () => {
  it('asks 24 prompts: 16 interactive tools and 8 dashboards, each with one reference block', () => {
    expect(prompts).toHaveLength(24)
    expect(prompts.filter((prompt) => prompt.kind === 'tool')).toHaveLength(16)
    expect(prompts.filter((prompt) => prompt.kind === 'dashboard')).toHaveLength(8)
    const ids = prompts.map((prompt) => prompt.id)
    expect(new Set(ids).size).toBe(24)
    const files = readdirSync(join(here, 'fixtures')).filter((file) => file.endsWith('.kp-ui'))
    expect(files.map((file) => file.replace(/\.kp-ui$/, '')).sort()).toEqual([...ids].sort())
  })

  it.each(prompts.map((prompt) => [prompt.id, prompt] as const))(
    '%s: the reference block checks clean, passes and holds its checks',
    (id, prompt) => {
      const report = lintKpUiBlock(fixtureOf(id))
      expect(report.issues).toEqual([])
      const score = scoreKpUiBenchmarkAnswer(prompt, reply(id))
      expect(score.reasons).toEqual([])
      expect(score.missingFunctions).toEqual([])
      expect(score.passed).toBe(true)
      expect(failedKpUiBenchmarkChecks(fixtureOf(id), prompt.checks)).toEqual([])
    }
  )

  it.each(prompts.map((prompt) => [prompt.id] as const))(
    '%s: the reference block reads as Markdown where it cannot be drawn',
    (id) => {
      const block = compileKpUiBlock(fixtureOf(id))
      const state = new KpUiMessageState()
      state.declare(0, block.state)
      const text = kpUiToMarkdown(block.root, state.getReading())
      expect(text.trim().length).toBeGreaterThan(20)
      expect(text).not.toContain('[object Object]')
    }
  )

  it('covers every tag and every function between its reference blocks', () => {
    const tags = new Set<string>()
    const functions = new Set<string>()
    for (const prompt of prompts) {
      const report = lintKpUiBlock(fixtureOf(prompt.id))
      report.tags.forEach((tag) => tags.add(tag))
      report.functions.forEach((name) => functions.add(name))
    }
    expect(KP_UI_TAG_NAMES.filter((tag) => !tags.has(tag))).toEqual([])
    const callable = new Set([...KP_UI_FUNCTIONS.keys(), ...KP_UI_LIST_FUNCTION_NAMES, 'if'])
    expect([...callable].filter((name) => !functions.has(name))).toEqual([])
    expect(KP_UI_TAG_NAMES).toHaveLength(49)
    expect(callable.size).toBe(70)
  })

  it('fails an answer without a block, with two blocks, or missing what the prompt asks for', () => {
    const prompt = prompts.find((entry) => entry.id === 'trip-itinerary')
    if (!prompt) {
      throw new Error('trip-itinerary is missing')
    }
    expect(
      scoreKpUiBenchmarkAnswer(prompt, 'Two days: Ferry Building, then Coit Tower.')
    ).toMatchObject({
      passed: false,
      reasons: ['no kp-ui block']
    })
    const twice = `${reply('trip-itinerary')}\n${reply('trip-itinerary')}`
    expect(scoreKpUiBenchmarkAnswer(prompt, twice).reasons).toEqual([
      '2 kp-ui blocks, where one is asked for'
    ])
    const plain = scoreKpUiBenchmarkAnswer(prompt, '```kp-ui\n<Text>Two days</Text>\n```')
    expect(plain.missingTags).toEqual(['Map', 'MapMarker', 'Carousel', 'SearchImage'])
    expect(plain.passed).toBe(false)
    expect(extractKpUiBlocks(twice)).toHaveLength(2)
  })

  it('refuses a prompts file of another format or with a prompt missing a field', () => {
    expect(() => readKpUiBenchmarkPrompts({ format: 'other', prompts: [] })).toThrow(/not a/)
    const broken = { format: 'kp-ui-benchmark/prompts@1', prompts: [{ id: 'x', kind: 'tool' }] }
    expect(() => readKpUiBenchmarkPrompts(broken)).toThrow(/prompt 1/)
  })
})
