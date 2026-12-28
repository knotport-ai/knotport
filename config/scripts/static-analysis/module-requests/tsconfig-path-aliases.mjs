// The import names tsconfig files give to folders, such as `@/store` for `src/renderer/src/store`. The
// bundlers repeat them, so a check that reads import statements has to know them too.
import { globSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript-api'

const TSCONFIG_PATTERNS = ['tsconfig*.json', '{src,config,tests,packages,mobile}/**/tsconfig*.json']

/** @typedef {{ prefix: string, suffix: string, target: string }} PathAlias `target` is repo-relative
 *  and may hold one `*`, for what an import has between `prefix` and `suffix`. */

/** @returns {PathAlias[]} */
export function pathAliasesOf(tsconfigFile, contents) {
  const { config, error } = ts.parseConfigFileTextToJson(tsconfigFile, contents)
  if (error) {
    throw new Error(`${tsconfigFile}: ${ts.flattenDiagnosticMessageText(error.messageText, '\n')}`)
  }
  const { baseUrl = '.', paths = {} } = config?.compilerOptions ?? {}
  const base = path.posix.join(path.posix.dirname(tsconfigFile), baseUrl)
  return Object.entries(paths).flatMap(([name, targets]) => {
    const [prefix, suffix = null] = name.split('*')
    return targets.map((target) => ({
      prefix,
      suffix,
      target: path.posix.join(base, target)
    }))
  })
}

/** Every alias in the repository, whichever project it is for: a name means the same in each. */
export function collectPathAliases(root) {
  return globSync(TSCONFIG_PATTERNS, {
    cwd: root,
    exclude: ['**/node_modules/**', '**/.*/**', '**/dist/**', '**/out/**', '**/build/**']
  }).flatMap((file) =>
    pathAliasesOf(file.replaceAll('\\', '/'), readFileSync(path.join(root, file), 'utf8'))
  )
}

/** The repo-relative places an import may mean by its alias. */
export function aliasTargets(aliases, specifier) {
  return aliases.flatMap(({ prefix, suffix, target }) => {
    if (suffix === null) {
      return specifier === prefix ? [target] : []
    }
    const matches =
      specifier.length >= prefix.length + suffix.length &&
      specifier.startsWith(prefix) &&
      specifier.endsWith(suffix)
    const rest = specifier.slice(prefix.length, specifier.length - suffix.length)
    return matches ? [path.posix.normalize(target.replace('*', () => rest))] : []
  })
}
