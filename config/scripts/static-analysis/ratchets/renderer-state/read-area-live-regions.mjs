// Live regions written by hand for a read that a ReadArea in the same file draws. The ReadArea already
// announces that it is loading or failed, so a screen reader would say it twice.
import ts from 'typescript-api'
import { calledName, each, isEquality, some, unwrap } from './component-requests.mjs'

const AREA = 'ReadArea'
// What a ReadArea is given to draw in place of an answer, or beside an old one.
const AREA_SLOTS = new Set(['loading', 'failed', 'refreshFailed', 'failureLine', 'standIn'])

function isOpeningTag(node) {
  return ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)
}

function attributeOf(tag, name) {
  return tag.attributes.properties.find(
    (attribute) => ts.isJsxAttribute(attribute) && attribute.name.getText() === name
  )
}

function parse(file, text) {
  const kind = file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind)
}

/** Follows imports, aliases and re-exports to the component itself. */
class AreaNames {
  #readModule
  #seen = new Set()

  constructor(readModule) {
    this.#readModule = readModule
  }

  /** Whether `name` in `tree` is the ReadArea component. */
  isArea(tree, name) {
    for (const statement of tree.statements) {
      if (ts.isImportDeclaration(statement)) {
        const from = statement.moduleSpecifier.text
        const { name: whole, namedBindings: named } = statement.importClause ?? {}
        if (whole?.text === name) {
          return this.#isExported(tree, from, 'default')
        }
        const element =
          named &&
          ts.isNamedImports(named) &&
          named.elements.find((candidate) => candidate.name.text === name)
        if (element) {
          return this.#isExported(tree, from, (element.propertyName ?? element.name).text)
        }
        if (named && ts.isNamespaceImport(named) && name.startsWith(`${named.name.text}.`)) {
          return this.#isExported(tree, from, name.slice(named.name.text.length + 1))
        }
      }
      const alias = ts.isVariableStatement(statement)
        ? statement.declarationList.declarations.find((one) => one.name.getText() === name)
        : undefined
      if (alias?.initializer) {
        const original = unwrap(alias.initializer).getText()
        return original !== name && /^[\w.]+$/.test(original) && this.isArea(tree, original)
      }
    }
    return name === AREA
  }

  /** Whether module `from` gives out the component under `name`. */
  #isExported(tree, from, name) {
    if (name === AREA) {
      return true
    }
    const module = this.#readModule(tree.fileName, from)
    const key = `${module?.file} ${name}`
    if (!module?.text.includes(AREA) || this.#seen.has(key)) {
      return false
    }
    this.#seen.add(key)
    const exporter = parse(module.file, module.text)
    return exporter.statements.some((statement) => {
      if (ts.isExportAssignment(statement)) {
        return name === 'default' && this.isArea(exporter, statement.expression.getText())
      }
      if (!ts.isExportDeclaration(statement)) {
        return ts.isVariableStatement(statement) && this.isArea(exporter, name)
      }
      const source = statement.moduleSpecifier?.text
      if (!statement.exportClause) {
        return this.#isExported(exporter, source, name)
      }
      const element =
        ts.isNamedExports(statement.exportClause) &&
        statement.exportClause.elements.find((candidate) => candidate.name.text === name)
      const original = element && (element.propertyName ?? element.name).text
      return Boolean(
        element &&
        (source ? this.#isExported(exporter, source, original) : this.isArea(exporter, original))
      )
    })
  }
}

/** What the file can tell about the reads its areas draw. */
class DrawnReads {
  #reads = new Set()
  #loose = new Set()
  #values = new Map()

  constructor(tree, areas) {
    for (const area of areas) {
      const value = attributeOf(area, 'read')?.initializer
      if (value && ts.isJsxExpression(value) && value.expression) {
        this.#reads.add(unwrap(value.expression).getText())
      }
    }
    each(tree, (node) => {
      if (!ts.isVariableDeclaration(node) || !node.initializer) {
        return
      }
      if (ts.isIdentifier(node.name)) {
        this.#values.set(node.name.text, node.initializer)
      } else if (ts.isObjectBindingPattern(node.name)) {
        this.#addLooseNames(node.name)
      }
    })
  }

  /** `loading` and `error` of `const { read, loading, error } = …`. */
  #addLooseNames({ elements }) {
    const named = (element) => (element.propertyName ?? element.name).getText()
    if (elements.some((one) => named(one) === 'read' && this.#reads.has(one.name.getText()))) {
      for (const element of elements) {
        if (/^(?:loading|error)$/.test(named(element))) {
          this.#loose.add(element.name.getText())
        }
      }
    }
  }

  /** `read.status`, `read.stale`, or `loading` of the object that `read` came from. */
  #fieldOf(node) {
    if (!ts.isPropertyAccessExpression(node)) {
      return null
    }
    const owner = unwrap(node.expression).getText()
    const isLoose = /^(?:loading|error)$/.test(node.name.text) && this.#reads.has(`${owner}.read`)
    return this.#reads.has(owner) || isLoose ? node.name.text : null
  }

  /** Whether the read is loading or failed whenever `condition` is `truth`. */
  isUnanswered(condition, truth, seen = []) {
    const test = unwrap(condition)
    const ask = (part, wanted) => this.isUnanswered(part, wanted, seen)
    if (ts.isPrefixUnaryExpression(test)) {
      return ask(test.operand, !truth)
    }
    if (isEquality(test)) {
      return this.#isUnansweredWhenEqual(test, truth, ask)
    }
    if (ts.isBinaryExpression(test)) {
      const isAnd = test.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
      const isOr = test.operatorToken.kind === ts.SyntaxKind.BarBarToken
      const sides = [test.left, test.right].map((side) => ask(side, truth))
      // Both sides hold when `a && b` is true, or when `a || b` is false.
      return (isAnd || isOr) && (isAnd === truth ? sides.some(Boolean) : sides.every(Boolean))
    }
    if (ts.isCallExpression(test)) {
      const isOfRead = test.arguments.some((part) => this.#reads.has(unwrap(part).getText()))
      return truth && isOfRead && /fail/i.test(calledName(test))
    }
    if (ts.isIdentifier(test)) {
      const value = seen.includes(test.text) ? undefined : this.#values.get(test.text)
      return this.#loose.has(test.text)
        ? truth
        : value !== undefined && this.isUnanswered(value, truth, [...seen, test.text])
    }
    return truth && /^(?:stale|failure|loading|error)$/.test(this.#fieldOf(test) ?? '')
  }

  #isUnansweredWhenEqual({ left, right, operatorToken }, truth, ask) {
    const isEqual = (operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken) === truth
    const value = unwrap(right)
    if (this.#fieldOf(unwrap(left)) === 'status' && ts.isStringLiteralLike(value)) {
      return isEqual ? /^(?:loading|failed)$/.test(value.text) : value.text === 'ready'
    }
    return !isEqual && /^(?:null|undefined)$/.test(value.getText()) && ask(left, true)
  }
}

/** The conditions a piece of markup is drawn under, as `[condition, truth]`. */
function conditionsOf(node) {
  const conditions = []
  for (let child = node, { parent } = node; parent; child = parent, { parent } = parent) {
    if (ts.isConditionalExpression(parent) && child !== parent.condition) {
      conditions.push([parent.condition, child === parent.whenTrue])
    } else if (ts.isIfStatement(parent) && child !== parent.expression) {
      conditions.push([parent.expression, child === parent.thenStatement])
    } else if (isAnd(parent) && child === parent.right) {
      conditions.push([parent.left, true])
    }
  }
  return conditions
}

function isAnd(node) {
  return (
    ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
  )
}

function saysNothing(node) {
  return /^(?:''|""|null|undefined|false)$/.test(unwrap(node).getText())
}

/** Whether `tag` is a live region. `aria-live="off"` and a role that only may be passed in are not. */
function isLiveRegion(tag) {
  const live = attributeOf(tag, 'aria-live')?.initializer?.getText()
  const role = attributeOf(tag, 'role')?.initializer?.getText()
  return live !== undefined ? !/^\W*off\W*$/.test(live) : /['"]status['"]/.test(role ?? '')
}

/**
 * Live regions that say a drawn read is loading or failed. One that can't be tied to the read, such as
 * "Saved", is left alone: taking it away would silence something nobody else says.
 */
export function readAreaLiveRegions(tree, readModule) {
  const names = new AreaNames(readModule)
  const areas = []
  const regions = []
  each(tree, (node) => {
    if (!isOpeningTag(node)) {
      return
    }
    if (attributeOf(node, 'read') && names.isArea(tree, node.tagName.getText())) {
      areas.push(node)
    } else if (isLiveRegion(node)) {
      regions.push(node)
    }
  })
  if (areas.length === 0 || regions.length === 0) {
    return []
  }
  const reads = new DrawnReads(tree, areas)
  const isShownUnanswered = (node) => {
    if (ts.isConditionalExpression(node)) {
      return [
        [node.whenTrue, true],
        [node.whenFalse, false]
      ].some(([shown, truth]) => !saysNothing(shown) && reads.isUnanswered(node.condition, truth))
    }
    return isAnd(node) && reads.isUnanswered(node.left, true)
  }
  const isInSlot = (region) =>
    ts.findAncestor(
      region,
      (part) =>
        ts.isJsxAttribute(part) &&
        AREA_SLOTS.has(part.name.getText()) &&
        areas.includes(part.parent.parent)
    ) !== undefined
  return regions.filter(
    (region) =>
      isInSlot(region) ||
      conditionsOf(region).some(([condition, truth]) => reads.isUnanswered(condition, truth)) ||
      some(
        ts.isJsxOpeningElement(region) ? region.parent : region,
        (part) => areas.includes(part) || isShownUnanswered(part)
      )
  )
}
