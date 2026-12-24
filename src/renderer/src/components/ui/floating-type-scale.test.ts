// Floating layers portal to <body>, so they sit outside every surface's type scale. main.css gives
// them one: text-sm and every larger step paint 13px. This keeps that rule wired to every primitive,
// and keeps type above 13px out of the source of anything rendered inside a floating layer.
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript-api'
import { describe, expect, it } from 'vitest'

const RENDERER = 'src/renderer/src'

/** Each floating primitive's content root, and the file that renders it. */
const FLOATING_SLOTS = {
  'hover-card-content': 'hover-card.tsx',
  'popover-content': 'popover.tsx',
  'tooltip-content': 'tooltip.tsx',
  'dropdown-menu-content': 'dropdown-menu.tsx',
  'dropdown-menu-sub-content': 'dropdown-menu.tsx',
  'context-menu-content': 'context-menu.tsx',
  'context-menu-sub-content': 'context-menu.tsx',
  'select-content': 'select.tsx'
} as const

const FLOATING_ROOTS = new Set([
  'HoverCardContent',
  'PopoverContent',
  'TooltipContent',
  'DropdownMenuContent',
  'DropdownMenuSubContent',
  'ContextMenuContent',
  'ContextMenuSubContent',
  'SelectContent'
])

/** A dialog or sheet opened from a floating layer is a modal with its own scale, not part of the layer. */
const MODAL = /(?:Dialog|Sheet)\w*$/

/** px sizes a floating surface may name: glyphs and codes, not type. Each says why. */
const ALLOWED: readonly { file: string; token: string; why: string }[] = [
  {
    file: 'components/github/CommentReactions.tsx',
    token: 'text-[18px]',
    why: 'reaction emoji glyphs'
  },
  {
    file: 'components/github/CommentReactions.tsx',
    token: 'text-lg',
    why: "the reaction Button's class, held at 13px here; its emoji span names 18px"
  },
  {
    file: 'components/workspace-emoji/WorkspaceEmojiSuggestionPopover.tsx',
    token: 'text-[16px]',
    why: 'the emoji glyph beside its shortcode'
  },
  {
    file: 'components/bots/BotPicturePicker.tsx',
    token: 'text-[18px]',
    why: "the large picture preview's initial"
  },
  {
    file: 'components/people/nearby/NearbyLanePanel.tsx',
    token: 'text-[18px]',
    why: 'the matching code two people compare digit by digit'
  }
]

type Finding = { file: string; line: number; token: string; via: string }

const STEP_ABOVE_SM = /^text-(?:base|lg|xl|[2-9]xl)$/
const PX_LITERAL = /^text-\[(\d+(?:\.\d+)?)(px|rem)\]$/

/** A font-size utility larger than the floating title step, or null. */
function oversized(token: string): string | null {
  const utility = token.slice(token.lastIndexOf(':') + 1).replace(/^!|!$/g, '')
  if (STEP_ABOVE_SM.test(utility)) {
    return utility
  }
  const literal = PX_LITERAL.exec(utility)
  if (!literal) {
    return null
  }
  const px = Number(literal[1]) * (literal[2] === 'rem' ? 16 : 1)
  return px > 13 ? utility : null
}

const sourceFiles = readdirSync(RENDERER, { recursive: true, encoding: 'utf8' })
  .filter((file) => /\.tsx?$/.test(file) && !/\.(?:test|spec|fixture)\.tsx?$|\.d\.ts$/.test(file))
  .map((file) => path.join(RENDERER, file))
const knownFiles = new Set(sourceFiles)
const sourceTexts = new Map<string, string>()
const parsed = new Map<string, ts.SourceFile>()

function textOf(file: string): string {
  let text = sourceTexts.get(file)
  if (text === undefined) {
    text = readFileSync(file, 'utf8')
    sourceTexts.set(file, text)
  }
  return text
}

function parse(file: string): ts.SourceFile {
  let source = parsed.get(file)
  if (!source) {
    const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
    source = ts.createSourceFile(file, textOf(file), ts.ScriptTarget.Latest, true, kind)
    parsed.set(file, source)
  }
  return source
}

function tagOf(node: ts.JsxOpeningElement | ts.JsxSelfClosingElement): string {
  const name = node.tagName.getText()
  return name.slice(name.lastIndexOf('.') + 1)
}

function resolveImport(from: string, specifier: string): string | null {
  const base = specifier.startsWith('@/')
    ? path.join(RENDERER, specifier.slice(2))
    : specifier.startsWith('.')
      ? path.join(path.dirname(from), specifier)
      : null
  if (!base) {
    return null
  }
  const candidates = [base, `${base}.tsx`, `${base}.ts`, `${base}/index.tsx`, `${base}/index.ts`]
  return candidates.find((candidate) => knownFiles.has(candidate)) ?? null
}

function importsOf(source: ts.SourceFile): Map<string, string> {
  const names = new Map<string, string>()
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !statement.importClause) {
      continue
    }
    if (!ts.isStringLiteral(statement.moduleSpecifier)) {
      continue
    }
    const target = resolveImport(source.fileName, statement.moduleSpecifier.text)
    const clause = statement.importClause
    if (!target) {
      continue
    }
    if (clause.name) {
      names.set(clause.name.text, target)
    }
    if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      for (const element of clause.namedBindings.elements) {
        names.set(element.name.text, target)
      }
    }
  }
  return names
}

/** A component's declaration in its file: function, class, or `const X = ...`. */
function declarationOf(source: ts.SourceFile, name: string): ts.Node | null {
  for (const statement of source.statements) {
    if (
      (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
      statement.name?.text === name
    ) {
      return statement
    }
    if (ts.isVariableStatement(statement)) {
      const declaration = statement.declarationList.declarations.find(
        (entry) => ts.isIdentifier(entry.name) && entry.name.text === name
      )
      if (declaration) {
        return declaration
      }
    }
  }
  return null
}

/** Where a component used in `source` is declared, when it is declared in the renderer. */
function componentFile(source: ts.SourceFile, name: string): string | null {
  if (declarationOf(source, name)) {
    return source.fileName
  }
  return importsOf(source).get(name) ?? null
}

/** Component functions in a file, with the props their first parameter destructures. */
function componentsIn(
  source: ts.SourceFile
): { name: string; body: ts.Node; props: Set<string> }[] {
  const out: { name: string; body: ts.Node; props: Set<string> }[] = []
  const add = (name: string, fn: ts.SignatureDeclaration & { body?: ts.Node }): void => {
    const first = fn.parameters[0]
    const props = new Set<string>()
    if (first && ts.isObjectBindingPattern(first.name)) {
      for (const element of first.name.elements) {
        props.add((element.propertyName ?? element.name).getText())
      }
    }
    if (first && ts.isIdentifier(first.name)) {
      props.add(`${first.name.text}.*`)
    }
    if (fn.body) {
      out.push({ name, body: fn.body, props })
    }
  }
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionDeclaration(node) && node.name && /^[A-Z]/.test(node.name.text)) {
      add(node.name.text, node)
    } else if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      /^[A-Z]/.test(node.name.text)
    ) {
      const init = node.initializer
      if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) {
        add(node.name.text, init)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return out
}

function isFloatingRoot(node: ts.Node): node is ts.JsxElement {
  return ts.isJsxElement(node) && FLOATING_ROOTS.has(tagOf(node.openingElement))
}

/** Wrapper components that render one of their own props inside a floating root, keyed file#name. */
function findWrappers(files: readonly string[]): Map<string, Set<string>> {
  const wrappers = new Map<string, Set<string>>()
  const slot = (key: string, prop: string): void => {
    const slots = wrappers.get(key) ?? new Set<string>()
    slots.add(prop)
    wrappers.set(key, slots)
  }
  for (const file of files) {
    const source = parse(file)
    const components = componentsIn(source)
    for (const component of components) {
      const key = `${file}#${component.name}`
      const scan = (node: ts.Node, inside: boolean): void => {
        const within = inside || isFloatingRoot(node)
        // Any read of a prop inside the root forwards it: `{card}`, `{details(focus)}`, `{props.card}`.
        if (within && ts.isIdentifier(node) && component.props.has(node.text)) {
          const parent = node.parent
          const isName =
            (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
            ts.isJsxAttribute(parent) ||
            (ts.isPropertyAssignment(parent) && parent.name === node)
          if (!isName) {
            slot(key, node.text)
          }
        }
        if (
          within &&
          ts.isPropertyAccessExpression(node) &&
          component.props.has(`${node.expression.getText()}.*`)
        ) {
          slot(key, node.name.text)
        }
        ts.forEachChild(node, (child) => scan(child, within))
      }
      scan(component.body, false)
    }
    // A wrapper that spreads its props into a wrapper in the same file forwards the same slots.
    for (const component of components) {
      const forward = (node: ts.Node): void => {
        if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
          const spreads = node.attributes.properties.some((attribute) =>
            ts.isJsxSpreadAttribute(attribute)
          )
          const inner = wrappers.get(`${file}#${tagOf(node)}`)
          if (spreads && inner) {
            for (const prop of inner) {
              slot(`${file}#${component.name}`, prop)
            }
          }
        }
        ts.forEachChild(node, forward)
      }
      forward(component.body)
    }
  }
  return wrappers
}

type Scan = { findings: Finding[]; reached: Set<string> }

function scanFloating(): Scan {
  const findings = new Map<string, Finding>()
  const followed = new Set<string>()
  const reached = new Set<string>()

  const visitContent = (source: ts.SourceFile, node: ts.Node, via: string, depth: number): void => {
    const imports = importsOf(source)
    const children = new Set<string>()
    const walk = (current: ts.Node): void => {
      if (ts.isJsxElement(current) && MODAL.test(tagOf(current.openingElement))) {
        return
      }
      if (
        ts.isStringLiteralLike(current) ||
        ts.isTemplateHead(current) ||
        ts.isTemplateMiddle(current) ||
        ts.isTemplateTail(current)
      ) {
        for (const token of current.text.split(/\s+/)) {
          const hit = oversized(token)
          if (hit) {
            const line = source.getLineAndCharacterOfPosition(current.getStart()).line + 1
            const file = path.relative(RENDERER, source.fileName)
            findings.set(`${file}:${line}:${hit}`, { file, line, token: hit, via })
          }
        }
      }
      if (ts.isPropertyAssignment(current) && current.name.getText() === 'fontSize') {
        const value = Number.parseFloat(current.initializer.getText().replace(/['"]/g, ''))
        if (value > 13) {
          const line = source.getLineAndCharacterOfPosition(current.getStart()).line + 1
          const file = path.relative(RENDERER, source.fileName)
          findings.set(`${file}:${line}:fontSize`, { file, line, token: `fontSize: ${value}`, via })
        }
      }
      if (ts.isJsxOpeningElement(current) || ts.isJsxSelfClosingElement(current)) {
        const tag = tagOf(current)
        if (/^[A-Z]/.test(tag) && !FLOATING_ROOTS.has(tag) && !MODAL.test(tag)) {
          children.add(tag)
        }
      }
      ts.forEachChild(current, walk)
    }
    walk(node)
    if (depth >= 4) {
      return
    }
    for (const name of children) {
      const file = declarationOf(source, name) ? source.fileName : imports.get(name)
      // Shared primitives are sized by the floating scale itself and have their own tests.
      if (!file || file.startsWith(path.join(RENDERER, 'components/ui/'))) {
        continue
      }
      const key = `${file}#${name}`
      const declaration = declarationOf(parse(file), name)
      if (!declaration) {
        continue
      }
      reached.add(`${via.split(' > ')[0]} > ${path.relative(RENDERER, file)}#${name}`)
      if (!followed.has(key)) {
        followed.add(key)
        visitContent(parse(file), declaration, `${via} > ${name}`, depth + 1)
      }
    }
  }

  const rootFiles = sourceFiles.filter((file) =>
    /<(?:HoverCardContent|PopoverContent|TooltipContent|DropdownMenuContent|DropdownMenuSubContent|ContextMenuContent|ContextMenuSubContent|SelectContent)\b|toast\.custom\(/.test(
      textOf(file)
    )
  )
  for (const file of rootFiles) {
    const source = parse(file)
    const visit = (node: ts.Node): void => {
      if (isFloatingRoot(node)) {
        visitContent(source, node, tagOf(node.openingElement), 0)
        return
      }
      if (ts.isCallExpression(node) && node.expression.getText() === 'toast.custom') {
        visitContent(source, node, 'toast.custom', 0)
        return
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }

  const wrappers = findWrappers(rootFiles)
  const names = new Set([...wrappers.keys()].map((key) => key.slice(key.indexOf('#') + 1)))
  const usage = new RegExp(`<(?:${[...names].join('|')})\\b`)
  for (const file of sourceFiles.filter((candidate) => usage.test(textOf(candidate)))) {
    const source = parse(file)
    const visit = (node: ts.Node): void => {
      const opening = ts.isJsxElement(node)
        ? node.openingElement
        : ts.isJsxSelfClosingElement(node)
          ? node
          : null
      const tag = opening ? tagOf(opening) : null
      const owner = tag ? componentFile(source, tag) : null
      const slots = tag && owner ? wrappers.get(`${owner}#${tag}`) : undefined
      if (opening && slots) {
        for (const attribute of opening.attributes.properties) {
          if (
            ts.isJsxAttribute(attribute) &&
            attribute.initializer &&
            slots.has(attribute.name.getText())
          ) {
            visitContent(source, attribute.initializer, `${tag}.${attribute.name.getText()}`, 0)
          }
        }
        if (ts.isJsxElement(node) && slots.has('children')) {
          for (const child of node.children) {
            visitContent(source, child, `${tag}.children`, 0)
          }
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  const sorted = [...findings.values()].sort(
    (a, b) => a.file.localeCompare(b.file) || a.line - b.line
  )
  return { findings: sorted, reached }
}

let scanned: Scan | null = null
function floatingScan(): Scan {
  scanned ??= scanFloating()
  return scanned
}

function floatingScaleBlock(css: string): string {
  const start = css.indexOf(":where(\n  [data-slot='hover-card-content']")
  expect(start).toBeGreaterThan(-1)
  return css.slice(start, css.indexOf('}', start) + 1)
}

describe('floating type scale', () => {
  it('puts every floating primitive on the 13px desktop scale', () => {
    const block = floatingScaleBlock(readFileSync(path.join(RENDERER, 'assets/main.css'), 'utf8'))
    for (const [slot, file] of Object.entries(FLOATING_SLOTS)) {
      expect(block).toContain(`[data-slot='${slot}']`)
      const primitive = readFileSync(path.join(RENDERER, 'components/ui', file), 'utf8')
      expect(primitive).toContain(`data-slot="${slot}"`)
    }
    for (const step of ['sm', 'base', 'lg', 'xl', '2xl', '3xl']) {
      expect(block).toContain(`--text-${step}: 0.8125rem;`)
      expect(block).toContain(`--text-${step}--line-height: calc(1.25 / 0.8125);`)
    }
    // Metadata and hints keep Tailwind's 12px and the app's 11px steps.
    expect(block).not.toMatch(/--text-(?:xs|2xs|3xs)\b/)
  })

  it(
    'keeps type above 13px out of everything rendered inside a floating layer',
    { timeout: 60_000 },
    () => {
      const { findings } = floatingScan()
      const allowed = (finding: Finding): boolean =>
        ALLOWED.some((entry) => entry.file === finding.file && entry.token === finding.token)
      expect(findings.filter((finding) => !allowed(finding))).toEqual([])
      // An allowance that no longer matches anything is removed with the size it allowed.
      for (const entry of ALLOWED) {
        expect(
          findings.some((finding) => finding.file === entry.file && finding.token === entry.token),
          `${entry.file} ${entry.token} (${entry.why})`
        ).toBe(true)
      }
    }
  )

  it('reaches content a wrapper forwards into its floating root', { timeout: 60_000 }, () => {
    const { reached } = floatingScan()
    // The Bot item row hands its preview to BotRowHoverCard, which spreads its props into a hover card.
    expect(reached).toContain(
      'BotRowHoverCard.card > components/bots/items/BotItemOwnerAction.tsx#BotItemDecisionPreview'
    )
    expect(reached).toContain(
      'BotRowHoverCard.card > components/bots/items/BotItemHoverPreview.tsx#BotItemProgressPeek'
    )
    // A render prop read inside the root forwards its content too.
    expect(reached).toContain(
      'BotSidebarRow.hoverDetails > components/bots/BotHoverDetails.tsx#BotHoverDetails'
    )
    // A toast body is a floating layer too.
    expect([...reached].some((entry) => entry.startsWith('toast.custom > '))).toBe(true)
  })
})
