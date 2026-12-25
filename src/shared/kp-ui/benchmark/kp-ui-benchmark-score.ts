// How one answer to a benchmark prompt is judged, the same offline and against live models: the
// reply holds one kp-ui block, the block checks clean, and it draws what the prompt calls for.
import { compileKpUiBlock } from '../compiler/kp-ui-block-compiler'
import { evaluateKpUiExpression } from '../expression/kp-ui-expression-evaluator'
import { parseKpUiExpression } from '../expression/kp-ui-expression-parser'
import { lintKpUiBlock, type KpUiLintReport } from '../lint/kp-ui-block-lint'
import { KpUiMessageState } from '../kp-ui-state'

export type KpUiBenchmarkPrompt = {
  readonly id: string
  readonly kind: 'tool' | 'dashboard'
  readonly title: string
  readonly prompt: string
  /** Tags the answer must draw, by their catalog names; functions it is expected to use. */
  readonly requires: { readonly tags: readonly string[]; readonly functions: readonly string[] }
  /** Expressions that hold in the reference block's starting state. */
  readonly checks: readonly string[]
}

export type KpUiBenchmarkScore = {
  readonly id: string
  readonly passed: boolean
  readonly block: string | null
  readonly report: KpUiLintReport | null
  readonly missingTags: readonly string[]
  /** Expected functions the answer did without; reported, never a failure on its own. */
  readonly missingFunctions: readonly string[]
  readonly reasons: readonly string[]
}

const FENCE = /```kp-ui[^\n]*\n([\s\S]*?)```/g

export const KP_UI_BENCHMARK_FORMAT = 'kp-ui-benchmark/prompts@1'

const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
const isTextList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(isText)
/** A field of a parsed JSON object, whatever it holds. */
const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null && Object.hasOwn(value, key)
    ? Reflect.get(value, key)
    : undefined

function readPrompt(value: unknown): KpUiBenchmarkPrompt | null {
  const [id, kind, title, prompt, checks] = ['id', 'kind', 'title', 'prompt', 'checks'].map((key) =>
    field(value, key)
  )
  const tags = field(field(value, 'requires'), 'tags')
  const functions = field(field(value, 'requires'), 'functions')
  return isText(id) &&
    (kind === 'tool' || kind === 'dashboard') &&
    isText(title) &&
    isText(prompt) &&
    isTextList(tags) &&
    isTextList(functions) &&
    isTextList(checks)
    ? { id, kind, title, prompt, requires: { tags, functions }, checks }
    : null
}

/** The prompts of a benchmark file, or an error naming what is wrong with it. */
export function readKpUiBenchmarkPrompts(raw: unknown): KpUiBenchmarkPrompt[] {
  const list = field(raw, 'prompts')
  if (field(raw, 'format') !== KP_UI_BENCHMARK_FORMAT || !Array.isArray(list)) {
    throw new Error(`not a ${KP_UI_BENCHMARK_FORMAT} file`)
  }
  return list.map((entry: unknown, index) => {
    const prompt = readPrompt(entry)
    if (!prompt) {
      throw new Error(`prompt ${index + 1} is not well formed`)
    }
    return prompt
  })
}

/** The kp-ui blocks in a reply, in order. */
export function extractKpUiBlocks(reply: string): string[] {
  return [...reply.matchAll(FENCE)].map((match) => match[1] ?? '')
}

export function scoreKpUiBenchmarkAnswer(
  prompt: KpUiBenchmarkPrompt,
  reply: string
): KpUiBenchmarkScore {
  const blocks = extractKpUiBlocks(reply)
  const block = blocks[0] ?? null
  if (block === null) {
    return {
      id: prompt.id,
      passed: false,
      block,
      report: null,
      missingTags: prompt.requires.tags,
      missingFunctions: prompt.requires.functions,
      reasons: ['no kp-ui block']
    }
  }
  const report = lintKpUiBlock(block)
  const used = new Set([...report.tags, ...report.functions])
  const missingTags = prompt.requires.tags.filter((tag) => !used.has(tag))
  const missingFunctions = prompt.requires.functions.filter((name) => !used.has(name))
  const reasons = [
    ...(blocks.length > 1 ? [`${blocks.length} kp-ui blocks, where one is asked for`] : []),
    ...report.issues
      .filter((issue) => issue.level === 'error')
      .map((issue) => `${issue.code}: ${issue.detail}`),
    ...missingTags.map((tag) => `does not draw ${tag}`)
  ]
  return {
    id: prompt.id,
    passed: reasons.length === 0,
    block,
    report,
    missingTags,
    missingFunctions,
    reasons
  }
}

/** The checks that do not hold in `source`'s starting state. */
export function failedKpUiBenchmarkChecks(source: string, checks: readonly string[]): string[] {
  const state = new KpUiMessageState()
  state.declare(0, compileKpUiBlock(source).state)
  const scope = state.getReading()
  return checks.filter((check) => {
    const expression = parseKpUiExpression(check)
    return !expression || evaluateKpUiExpression(expression, scope) !== true
  })
}
