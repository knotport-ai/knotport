import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import ts from 'typescript-api'
import {
  formatCountBaseline,
  parseCountNotes,
  readTrackedSources,
  runCountRatchet,
  totalCount
} from '../../ratchet-baseline/ratchet-baseline.mjs'
import {
  RENDERED_BYTES_BASELINE_PATH,
  RENDERED_BYTES_HEADER,
  SKILL_CARD_MAX_BYTES,
  collectRenderedPromptBytes,
  findAllCapsBoosters,
  lintSkillCards
} from './rendered-prompt-bytes.mjs'

// Ratchet gate for core prompt modules and bundled skill guides.
//
// Tracks whole-file line counts for the core bot/worker prompt files and every
// tracked guide under skill-guides/ (including nested references/), plus AST line
// spans for the prompt/rule bindings inside the bot and worker prompt modules
// so prompt growth cannot hide behind comment or code deletions.

export const BASELINE_PATH = 'config/prompt-budget-baseline.txt'

export const PROMPT_SOURCE_FILES = [
  'src/main/bots/bot-preamble.ts',
  'src/main/bots/bot-process-guidance.ts',
  'src/main/runtime/orchestration/workers/launch/worker-protocol.ts',
  'src/main/runtime/orchestration/workers/launch/worker-protocol-text.ts',
  'src/main/runtime/orchestration/workers/launch/worker-dispatch-preamble.ts'
]

// Every harness profile renders the bot-preamble.ts bindings and WORKER_PROTOCOL_CONTRACT; guided
// agents also get the bot-process-guidance.ts bindings and WORKER_PROTOCOL_CADENCE.
export const PROMPT_SECTION_BINDINGS = new Map([
  ['src/main/bots/bot-preamble.ts', ['BOT_TOOLS', 'BOT_BOUNDARY_RULES']],
  [
    'src/main/bots/bot-process-guidance.ts',
    ['BOT_TOOL_GUIDANCE', 'BOT_PROCESS_GUIDANCE', 'botItemRules', 'FIRST_RUN_RULES']
  ],
  [
    'src/main/runtime/orchestration/workers/launch/worker-protocol-text.ts',
    ['WORKER_PROTOCOL_CONTRACT', 'WORKER_PROTOCOL_CADENCE']
  ]
])

const PROMPT_SOURCE_FILE_SET = new Set(PROMPT_SOURCE_FILES)

export const HEADER = [
  '# Line budgets for core prompt modules, their rule/protocol sections, and bundled skill guides.',
  '# This is a RATCHET: counts may only go DOWN. Trim prompts or guides instead of growing them.',
  '# Prune after shrinking: pnpm check:prompt-budget-ratchet --prune'
]

function isBudgetedPath(rel) {
  return PROMPT_SOURCE_FILE_SET.has(rel) || (rel.startsWith('skill-guides/') && rel.endsWith('.md'))
}

export function countLines(text) {
  if (text.length === 0) {
    return 0
  }
  return text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n').length
}

function findTopLevelBindingNode(sourceFile, bindingName) {
  for (const statement of sourceFile.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (
          ts.isIdentifier(declaration.name) &&
          declaration.name.text === bindingName &&
          declaration.initializer
        ) {
          return ts.isArrowFunction(declaration.initializer)
            ? declaration.initializer.body
            : declaration.initializer
        }
      }
    } else if (
      ts.isFunctionDeclaration(statement) &&
      statement.name?.text === bindingName &&
      statement.body
    ) {
      return statement.body
    }
  }
  return null
}

function countAstNodeLines(sourceFile, node) {
  const start = node.getStart(sourceFile)
  const end = node.getEnd()
  if (end <= start) {
    return 0
  }
  const startLine = sourceFile.getLineAndCharacterOfPosition(start).line
  const endLine = sourceFile.getLineAndCharacterOfPosition(end - 1).line
  return endLine - startLine + 1
}

export function collectPromptSectionLines(rel, text) {
  const bindings = PROMPT_SECTION_BINDINGS.get(rel)
  if (!bindings || bindings.length === 0) {
    return new Map()
  }
  const sourceFile = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const sections = new Map()
  for (const binding of bindings) {
    const node = findTopLevelBindingNode(sourceFile, binding)
    if (!node) {
      continue
    }
    const lines = countAstNodeLines(sourceFile, node)
    if (lines > 0) {
      sections.set(`${rel}:${binding}`, lines)
    }
  }
  return sections
}

export function collectPromptBudgets(root = process.cwd()) {
  const counts = new Map()
  for (const [rel, text] of readTrackedSources(
    root,
    [...PROMPT_SOURCE_FILES, 'skill-guides'],
    isBudgetedPath
  )) {
    const lines = countLines(text)
    if (lines > 0) {
      counts.set(rel, lines)
    }
    for (const [key, sectionLines] of collectPromptSectionLines(rel, text)) {
      counts.set(key, sectionLines)
    }
  }
  return counts
}

function writeUpdatedBaseline(root, baselinePath, header, counts) {
  const file = path.join(root, baselinePath)
  const notes = fs.existsSync(file) ? parseCountNotes(fs.readFileSync(file, 'utf8')) : new Map()
  fs.writeFileSync(file, formatCountBaseline(counts, header, notes))
  return totalCount(counts)
}

export function main(root = process.cwd(), arg = undefined) {
  const cardErrors = lintSkillCards(root)
  for (const error of cardErrors) {
    console.error(error)
  }

  if (arg === '--update') {
    if (cardErrors.length > 0) {
      return 1
    }
    const lineTotal = writeUpdatedBaseline(root, BASELINE_PATH, HEADER, collectPromptBudgets(root))
    const byteTotal = writeUpdatedBaseline(
      root,
      RENDERED_BYTES_BASELINE_PATH,
      RENDERED_BYTES_HEADER,
      collectRenderedPromptBytes(root)
    )
    console.log(
      `Updated ${BASELINE_PATH} (${lineTotal} line(s)) and ${RENDERED_BYTES_BASELINE_PATH} (${byteTotal} byte(s)).`
    )
    return 0
  }

  const lineStatus = runCountRatchet(
    {
      name: 'prompt-budget',
      baselinePath: BASELINE_PATH,
      header: HEADER,
      collect: collectPromptBudgets,
      unit: 'line(s)',
      pruneCommand: 'pnpm check:prompt-budget-ratchet --prune',
      fix: [
        'Trim the prompt or skill guide back within its baseline instead of expanding it.',
        'When a prompt or guide intentionally shrinks, lock in the lower count with:',
        'pnpm check:prompt-budget-ratchet --prune'
      ]
    },
    root,
    arg
  )

  const byteStatus = runCountRatchet(
    {
      name: 'prompt-rendered-bytes',
      baselinePath: RENDERED_BYTES_BASELINE_PATH,
      header: RENDERED_BYTES_HEADER,
      collect: collectRenderedPromptBytes,
      unit: 'byte(s)',
      pruneCommand: 'pnpm check:prompt-budget-ratchet --prune',
      fix: [
        'Trim the rendered prompt, guide, or skill card back within its byte baseline instead of expanding it.',
        'When a rendered artifact intentionally shrinks, lock in the lower byte count with:',
        'pnpm check:prompt-budget-ratchet --prune'
      ]
    },
    root,
    arg
  )

  return lineStatus === 0 && byteStatus === 0 && cardErrors.length === 0 ? 0 : 1
}

export {
  RENDERED_BYTES_BASELINE_PATH,
  RENDERED_BYTES_HEADER,
  SKILL_CARD_MAX_BYTES,
  collectRenderedPromptBytes,
  findAllCapsBoosters,
  lintSkillCards
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main(process.cwd(), process.argv[2]))
}
