// A static check of one kp-ui block, for tests, benchmarks and anyone writing blocks: what the
// compiler had to leave out, what no function or cell answers to, and what draws empty at the start.
import { KpUiBlockCompiler } from '../compiler/kp-ui-block-compiler'
import {
  isKpUiCellElement,
  isKpUiElement,
  kpUiChildren,
  type KpUiElementNode
} from '../document/kp-ui-document'
import { KP_UI_FUNCTIONS } from '../expression/kp-ui-expression-functions'
import { KP_UI_LIST_FUNCTION_NAMES } from '../expression/kp-ui-list-functions'
import { KpUiMessageState } from '../kp-ui-state'
import { readKpUiExpressionUse } from './kp-ui-lint-expressions'
import { findKpUiBrokenTextExpressions } from './kp-ui-lint-source'
import { checkKpUiStartingValues, type KpUiValueIssue } from './kp-ui-lint-values'

export type KpUiLintCode =
  | KpUiValueIssue['code']
  | 'unknown-tag'
  | 'dropped-prop'
  | 'unclosed-tag'
  | 'degraded'
  | 'syntax'
  | 'unknown-function'
  | 'missing-lambda'
  | 'unknown-name'
  | 'unsafe-key'
  | 'empty-formula'
  | 'step-budget'

export type KpUiLintIssue = {
  readonly level: 'error' | 'warning'
  readonly code: KpUiLintCode
  readonly detail: string
}

export type KpUiLintReport = {
  readonly issues: readonly KpUiLintIssue[]
  readonly errors: number
  readonly warnings: number
  /** The tags drawn, after aliases, and the functions called, each sorted. */
  readonly tags: readonly string[]
  readonly functions: readonly string[]
}

/** Names every block may read without declaring them: constants, a list's position, pointer. */
const GIVEN_NAMES = new Set(['PI', 'E', 'i', 'item', 'px', 'py', 'checked'])
const LIST_ONLY = new Set(KP_UI_LIST_FUNCTION_NAMES.filter((name) => !KP_UI_FUNCTIONS.has(name)))

function tagsIn(node: KpUiElementNode, into: Set<string>): Set<string> {
  if (node.t !== '#block' && node.t !== '#group') {
    into.add(node.t)
  }
  // A Badge or a Meter in a table cell is drawn too.
  for (const cell of node.g ? [...node.g.head, ...node.g.rows.flat()] : []) {
    for (const part of typeof cell === 'string' ? [] : cell) {
      if (typeof part === 'object' && isKpUiCellElement(part)) {
        into.add(part.el)
      }
    }
  }
  for (const child of kpUiChildren(node)) {
    if (isKpUiElement(child)) {
      tagsIn(child, into)
    }
  }
  return into
}

/** The names a list or a Carousel gives each of its items. */
function itemNames(node: KpUiElementNode, into: Set<string>): Set<string> {
  if ((node.t === 'Each' || node.t === 'Carousel') && typeof node.p?.as === 'string') {
    into.add(node.p.as)
  }
  for (const child of kpUiChildren(node)) {
    if (isKpUiElement(child)) {
      itemNames(child, into)
    }
  }
  return into
}

function compile(source: string) {
  const compiler = new KpUiBlockCompiler(0)
  compiler.push(source)
  compiler.end()
  return { block: compiler.snapshot(), notes: compiler.notes, issues: compiler.issues }
}

export function lintKpUiBlock(source: string): KpUiLintReport {
  const { block, notes, issues: counts } = compile(source)
  const issues: KpUiLintIssue[] = []
  const error = (code: KpUiLintCode, detail: string) =>
    issues.push({ level: 'error', code, detail })
  const warn = (code: KpUiLintCode, detail: string) =>
    issues.push({ level: 'warning', code, detail })

  for (const note of notes) {
    if (note.kind === 'unknown-tag') {
      error('unknown-tag', note.name)
    } else {
      error('dropped-prop', `${note.tag}.${note.prop}`)
    }
  }
  if (counts.impliedClosings > 0) {
    error('unclosed-tag', String(counts.impliedClosings))
  }
  if (block.root.degraded) {
    error('degraded', block.root.degraded)
  }
  findKpUiBrokenTextExpressions(source).forEach((body) => error('syntax', body))

  const cells = new Set(block.state.map(([name]) => name))
  const formulas = new Set(
    block.state.flatMap((cell) => (cell[1] === 'fx' && cell[2][0] === 'fn' ? [cell[0]] : []))
  )
  const use = readKpUiExpressionUse(block, (name) => LIST_ONLY.has(name))
  const known = (name: string) =>
    name === 'if' || KP_UI_FUNCTIONS.has(name) || LIST_ONLY.has(name) || formulas.has(name)
  const functions = [...use.calls].filter((name) => !formulas.has(name)).sort()
  functions.filter((name) => !known(name)).forEach((name) => error('unknown-function', name))
  ;[...use.callsWithoutLambda].sort().forEach((name) => error('missing-lambda', name))
  ;[...use.unsafeKeys].sort().forEach((key) => error('unsafe-key', key))
  const given = new Set([...GIVEN_NAMES, ...itemNames(block.root, new Set()), ...use.lambdaNames])
  ;[...use.names]
    .filter((name) => !cells.has(name) && !given.has(name))
    .sort()
    .forEach((name) => warn('unknown-name', name))

  const state = new KpUiMessageState()
  state.declare(0, block.state)
  const scope = state.getReading()
  for (const [name, kind, expression] of block.state) {
    if (kind === 'fx' && expression[0] !== 'fn' && scope.get(name) === null) {
      warn('empty-formula', name)
    }
  }
  for (const issue of checkKpUiStartingValues(block.root, scope)) {
    issues.push(issue)
  }
  if ((scope.budget?.steps ?? 1) <= 0) {
    error('step-budget', 'the block runs out of steps before it is drawn')
  }
  return {
    issues,
    errors: issues.filter((issue) => issue.level === 'error').length,
    warnings: issues.filter((issue) => issue.level === 'warning').length,
    tags: [...tagsIn(block.root, new Set())].sort(),
    functions
  }
}
