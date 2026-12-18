import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import ts from 'typescript-api'
import { resolvePullRequestDiffBase } from '../../../git/pr-diff-base/git-pull-request-diff-base.mjs'
import {
  diffEntries,
  parseEntryBaseline,
  readTrackedSources,
  runEntryRatchet
} from '../../ratchet-baseline/ratchet-baseline.mjs'

const rootPath = 'src/renderer/'
const exemptState = /(?:^|\W)(?:focus(?:-visible|-within)?|forced-colors)(?:$|[^\w-])/
const dotOrIcon =
  /(?:^|[.\s-])(?:status-dot|icon|lucide)(?:$|[.\s:-])|\bsize-(?:[1-4](?:\.5)?|5)\b.*\brounded-full\b/
const edgeUtility =
  /^(?:border|(?:inset-)?ring|outline)(?:-[1-9]\d*|-\[(?:length:)?(?:\d*\.)?[1-9]\d*(?:px|rem|em)\])?$/
const spread = /(?:^|[\s,([])(?:0(?:px)?\s+){3}-?(?:\d*\.)?[1-9]\d*(?:px|rem|em)\b/
const candidate = /\b(?:border|outline|ring|shadow)\b|\b(?:boxShadow|borderWidth|outlineWidth)\b/

function classes(value, report) {
  if (dotOrIcon.test(value) && !/(?:^|\s)(?:badge|card|pill|chip|px-|py-)/.test(value)) {
    return
  }
  // An editable field needs a visible boundary. A pill styled with border-input still counts.
  const field =
    /\bborder-input\b/.test(value) &&
    /(?:placeholder:|file:|selection:)/.test(value) &&
    !value.includes('rounded-full')
  for (const token of value.split(/\s+/)) {
    if (exemptState.test(token)) {
      continue
    }
    const utility = token.replace(/^.*:(?=[^:\]]*(?:\[|$))/, '').replace(/^!|!$/g, '')
    if (field && utility === 'border') {
      continue
    }
    if (edgeUtility.test(utility) || /^\[(?:border|outline)(?:-width)?:[1-9]/.test(utility)) {
      report(utility)
    }
    if (utility.includes('shadow') && spread.test(utility.replaceAll('_', ' '))) {
      report('spread')
    }
  }
}

function declaration(key, value, report) {
  if (/^(?:boxShadow|box-shadow|--[\w-]+)$/.test(key) && spread.test(value)) {
    report('spread')
  }
  if (!/^(?:border|outline)(?:-?width)?$/i.test(key)) {
    return
  }
  if (/width$/i.test(key) && /(?:^|\s)0(?:px)?(?:\s|$)/.test(value)) {
    return
  }
  if (/^(?:none|hidden|unset|initial|0(?:[a-z%]+)?)(?:\s|$)/i.test(value)) {
    return
  }
  if (/^(?:\d*\.?\d+|solid|dashed|dotted|double|thin|medium|thick|var\(|calc\()/i.test(value)) {
    report(key)
  }
}

// Split selector lists only at top level. A shared :focus-visible can follow :is(a, b).
function exemptSelector(selector) {
  let start = 0
  let depth = 0
  const parts = []
  for (let index = 0; index < selector.length; index++) {
    const token = selector[index]
    if (token === '(' || token === '[') {
      depth++
    } else if (token === ')' || token === ']') {
      depth--
    } else if (token === ',' && depth === 0) {
      parts.push(selector.slice(start, index))
      start = index + 1
    }
  }
  parts.push(selector.slice(start))
  return parts.every((part) => exemptState.test(part) || dotOrIcon.test(part))
}

// Keep the enclosing selector for nested media queries and pseudo-elements.
function css(source, emit) {
  const scopes = []
  for (const part of source.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{};]*)([{};])/g)) {
    const line = part[1].trim()
    if (part[2] === '{') {
      scopes.push(line)
      continue
    }
    if (candidate.test(line) && !scopes.some(exemptSelector)) {
      const report = (rule) => emit(rule, `${scopes.join(' ')} ${line}`)
      if (line.startsWith('@apply ')) {
        classes(line, report)
      }
      const colon = line.indexOf(':')
      if (colon > 0) {
        declaration(line.slice(0, colon).trim(), line.slice(colon + 1).trim(), report)
      }
    }
    if (part[2] === '}') {
      scopes.pop()
    }
  }
}

function script(file, source, emit) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  function visit(node) {
    if (ts.isPropertyAssignment(node)) {
      const key = node.name.getText(tree).replace(/['"]/g, '')
      const value = node.initializer
      if (
        ts.isStringLiteralLike(value) ||
        ts.isNumericLiteral(value) ||
        ts.isTemplateExpression(value)
      ) {
        const prefix = ts.isTemplateExpression(value) ? value.head.text : value.text
        declaration(key, prefix, (rule) => emit(rule, node.getText(tree)))
      }
    }
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
      const text = node.text
      if (!candidate.test(text)) {
        return
      }
      if (text.includes('{') && text.includes(':')) {
        css(text, emit)
        return
      }
      if (ts.isJsxAttribute(node.parent) && node.parent.name.getText(tree) !== 'className') {
        return
      }
      // Disregard component variant names in comparisons and prop values.
      if (
        text === 'outline' &&
        !ts.isJsxAttribute(node.parent) &&
        !ts.isCallExpression(node.parent)
      ) {
        return
      }
      if (ts.isLiteralTypeNode(node.parent) || ts.isImportDeclaration(node.parent)) {
        return
      }
      if (!ts.isPropertyAssignment(node.parent) || node.parent.name !== node) {
        classes(text, (rule) => emit(rule, text))
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(tree)
}

// Declaration fingerprints survive line movement. Duplicate sites consume separate entries.
export function findings(file, source) {
  if (!candidate.test(source)) {
    return []
  }
  const counts = new Map()
  const entries = []
  const emit = (rule, context) => {
    const hash = createHash('sha256')
      .update(context.trim().replace(/\s+/g, ' '))
      .digest('hex')
      .slice(0, 12)
    const key = `${file} ${rule} ${hash}`
    const count = (counts.get(key) ?? 0) + 1
    counts.set(key, count)
    entries.push(count === 1 ? key : `${key}:${count}`)
  }
  if (file.endsWith('.html')) {
    for (const [, style] of source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) {
      css(style, emit)
    }
    for (const [, name, value] of source.matchAll(/\b(class|style)=["']([^"']*)["']/gi)) {
      if (name === 'style') {
        css(`element{${value}}`, emit)
      } else {
        classes(value, (rule) => emit(rule, value))
      }
    }
  } else if (file.endsWith('.css')) {
    css(source, emit)
  } else {
    script(file, source, emit)
  }
  return entries.sort()
}

export const ratchet = {
  name: 'borderless',
  baselinePath: 'config/borderless-baseline.txt',
  header: [
    '# Existing renderer strokes only. Each entry identifies a source, utility and declaration fingerprint.',
    '# Includes form controls, drag targets, diagrams and older custom surfaces awaiting migration.',
    '# Remove stale entries with pnpm check:borderless-ratchet --prune.'
  ],
  fix: ['Use a tonal fill, surface token or StatusBadge. Keep keyboard outlines on focus-visible.'],
  collect(root) {
    const files = readTrackedSources(
      root,
      ['--cached', '--others', '--exclude-standard', '--', rootPath],
      (file) =>
        /\.(?:[cm]?[jt]sx?|css|html)$/.test(file) &&
        !/(?:[.-](?:test|spec|fixtures?|stories|d)\.|\/(?:__tests__|__mocks__|fixtures|test-utils)\/)/.test(
          file
        )
    )
    return [...files]
      .flatMap(([file, source]) => findings(file.slice(rootPath.length), source))
      .sort()
  }
}

// Comparing against the base also catches a new stroke added together with a baseline edit.
export function addedAllowances(previous, proposed) {
  return diffEntries(parseEntryBaseline(proposed), parseEntryBaseline(previous)).added
}

function check(root, prune) {
  const requested = process.env.KNOTPORT_CODE_QUALITY_BASE || 'origin/main'
  const mergeBase = spawnSync('git', ['merge-base', 'HEAD', requested], {
    cwd: root,
    encoding: 'utf8'
  })
  const base = resolvePullRequestDiffBase(root, mergeBase.stdout?.trim() || 'HEAD')
  const previous = spawnSync('git', ['show', `${base}:${ratchet.baselinePath}`], {
    cwd: root,
    encoding: 'utf8'
  })
  // The initial rollout has no baseline in its parent.
  if (previous.status === 0) {
    const proposed = readFileSync(join(root, ratchet.baselinePath), 'utf8')
    const added = addedAllowances(previous.stdout, proposed)
    if (added.length) {
      console.error('The borderless baseline may only shrink.', ...added)
      return 1
    }
  }
  return runEntryRatchet(ratchet, root, prune ? '--prune' : undefined)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = check(process.cwd(), process.argv[2] === '--prune')
}
