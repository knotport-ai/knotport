import path from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript-api'
import { collectProcessHostSources } from './check-process-host-imports.mjs'
import { importTarget } from './check-compat-boundary-imports.mjs'
import { collectModuleSpecifiers } from '../module-requests/static-module-specifiers.mjs'
import { isTestOnlySourcePath } from './test-only-source-path.mjs'

const FOLDER = 'src/renderer/src/lib/read-state'
/** Makes read answers and tells a failure's raw cause. */
export const MAKER = `${FOLDER}/make-read-state`
/** What a screen imports instead: the types alone. */
export const ENTRY = `${FOLDER}/read-state.ts`

/** What may import it: the shared reads, stores that keep their own reads, the failure words and logs. */
export const MAKER_IMPORTERS = [
  ENTRY,
  'src/renderer/src/components/bots/bot-host-read-answer.ts',
  'src/renderer/src/components/bots/use-bot-host-read-state.ts',
  'src/renderer/src/components/settings/integrations/host-visit.ts',
  'src/renderer/src/components/settings/integrations/use-host-read.ts',
  'src/renderer/src/hooks/cached-read-answer.ts',
  'src/renderer/src/hooks/use-cached-async.ts',
  'src/renderer/src/lib/errors/describe-load-failure.ts'
]

/** Whether `specifier` leads to the maker, by whichever alias and through whatever `.` and `..`. */
function isMaker(file, specifier) {
  const target = importTarget(file, specifier.replace(/[?#].*$/, ''))
  return target !== null && path.posix.normalize(target).replace(/\.[cm]?[jt]sx?$/, '') === MAKER
}

/** Whether what `node` comes to can hold one of `names` or the maker itself. Calling one is a use, and a
 *  function's body runs later, so neither counts. */
function holds(file, names, node) {
  if (!node || ts.isTypeNode(node) || ts.isFunctionLike(node)) {
    return false
  }
  if (ts.isIdentifier(node)) {
    return names.has(node.text)
  }
  const visit = (child) => holds(file, names, child)
  if (ts.isCallExpression(node)) {
    const loads = node.expression.kind === ts.SyntaxKind.ImportKeyword
    return (
      node.arguments.some(visit) ||
      (loads && ts.isStringLiteralLike(node.arguments[0]) && isMaker(file, node.arguments[0].text))
    )
  }
  if (ts.isPropertyAccessExpression(node)) {
    return visit(node.expression)
  }
  if (ts.isPropertyAssignment(node)) {
    return visit(node.initializer)
  }
  return ts.forEachChild(node, (child) => visit(child) || undefined) === true
}

function boundNames(name) {
  return ts.isIdentifier(name)
    ? [name.text]
    : name.elements.flatMap((element) =>
        ts.isOmittedExpression(element) ? [] : boundNames(element.name)
      )
}

/** The values of the maker that `file` exports again by name, which would let any screen have them. */
function passedOn(file, contents) {
  const source = ts.createSourceFile(file, contents, ts.ScriptTarget.Latest, true)
  const held = new Set()
  const exported = []
  for (const node of source.statements) {
    if (ts.isImportDeclaration(node) && isMaker(file, node.moduleSpecifier.text)) {
      const { importClause } = node
      const bindings = importClause?.namedBindings
      if (!bindings || importClause.isTypeOnly) {
        continue
      }
      const names = ts.isNamespaceImport(bindings) ? [bindings] : bindings.elements
      names.filter((name) => !name.isTypeOnly).forEach((name) => held.add(name.name.text))
    }
  }
  // In the order they are written, as a constant is set before the next one can take it.
  for (const node of source.statements) {
    if (ts.isVariableStatement(node)) {
      const isExported = node.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword)
      for (const { name, initializer } of node.declarationList.declarations) {
        if (holds(file, held, initializer)) {
          boundNames(name).forEach((bound) => held.add(bound))
          exported.push(...(isExported ? boundNames(name) : []))
        }
      }
    }
  }
  for (const node of source.statements) {
    if (ts.isExportAssignment(node) && holds(file, held, node.expression)) {
      exported.push('default')
    } else if (ts.isExportDeclaration(node) && !node.isTypeOnly) {
      const direct = node.moduleSpecifier && isMaker(file, node.moduleSpecifier.text)
      if (direct && !(node.exportClause && ts.isNamedExports(node.exportClause))) {
        exported.push('*')
      } else if (direct || !node.moduleSpecifier) {
        exported.push(
          ...node.exportClause.elements
            .filter((element) => !element.isTypeOnly)
            .map((element) => (element.propertyName ?? element.name).text)
            .filter((name) => direct || held.has(name))
        )
      }
    }
  }
  return exported
}

export function assessReadStateImports(sources, specifiersFor = collectModuleSpecifiers) {
  const violations = []
  const name = path.posix.basename(MAKER)
  for (const [file, contents] of sources) {
    // An escape can hide the name.
    if (!contents.includes(name) && !contents.includes('\\')) {
      continue
    }
    if (
      isTestOnlySourcePath(file) ||
      !specifiersFor(file, contents).some((to) => isMaker(file, to))
    ) {
      continue
    }
    if (!MAKER_IMPORTERS.includes(file)) {
      violations.push(
        `${file}: import the types from ${ENTRY}; only the shared reads make an answer or see a failure's cause`
      )
      continue
    }
    for (const value of passedOn(file, contents)) {
      violations.push(
        `${file}: its export ${value} passes on a value of ${MAKER}, which screens could import here`
      )
    }
  }
  return violations.sort()
}

export function main(root, sharedSources, specifiersFor = collectModuleSpecifiers) {
  const violations = assessReadStateImports(
    sharedSources ?? collectProcessHostSources(root),
    specifiersFor
  )
  if (violations.length > 0) {
    console.error(`[read-state-imports]\n${violations.join('\n')}`)
    return 1
  }
  console.log(`[read-state-imports] ok; ${MAKER_IMPORTERS.length} files may make read answers`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main()
}
