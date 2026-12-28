// The repository carries two MCP SDKs. `@modelcontextprotocol/sdk` (v1) serves the hub, the relays and
// the Claude Agent SDK, which names it as a peer. The v2 client serves the event inbox alone: it stays
// in one main-process folder, so neither the renderer nor the CLI bundles it and no code mixes the two.
import { globSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { collectModuleSpecifiers } from '../module-requests/static-module-specifiers.mjs'
import { aliasTargets, collectPathAliases } from '../module-requests/tsconfig-path-aliases.mjs'

export const EVENTS_FOLDER = 'src/main/mcp-events'
export const V2_PACKAGE = /^@modelcontextprotocol\/(?:client|core|server)(?:\/|$)/
const V1_PACKAGE = /^@modelcontextprotocol\/sdk(?:\/|$)/
const NODE_MODULES = 'node_modules/'
/** Bundled apart from the main process, or shared with something that is. */
const OUTSIDE_MAIN =
  /^(?:src\/(?:renderer|preload|cli|shared|packages|wsl-guest)|mobile|packages)\//
const SOURCE_PATTERNS = ['src', 'config', 'tests', 'packages', 'mobile'].map(
  (directory) => `${directory}/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}`
)

/** What an import may mean: a path in the repository, or a package however it was reached. */
function targetsOf(file, specifier, aliases) {
  const normalized = specifier.replaceAll('\\', '/')
  const targets = normalized.startsWith('.')
    ? [path.posix.join(path.posix.dirname(file), normalized)]
    : [normalized, ...aliasTargets(aliases, normalized)]
  return targets.map((target) => {
    const installed = target.lastIndexOf(NODE_MODULES)
    return installed === -1 ? target : target.slice(installed + NODE_MODULES.length)
  })
}

function inEventsFolder(target) {
  return target === EVENTS_FOLDER || target.startsWith(`${EVENTS_FOLDER}/`)
}

/** The aliases that can reach what this guards without naming it. */
function tellingAliases(aliases) {
  return aliases.filter(({ target }) => {
    const [fixed] = target.split('*')
    return (
      fixed.includes('modelcontextprotocol') ||
      fixed.startsWith(EVENTS_FOLDER) ||
      (target.includes('*') && EVENTS_FOLDER.startsWith(fixed))
    )
  })
}

/** @param {Iterable<[string, string]>} sources Repo-relative paths with `/` separators, and contents.
 *  @param {import('../module-requests/tsconfig-path-aliases.mjs').PathAlias[]} aliases */
export function assessMcpClientBoundary(sources, aliases = []) {
  const violations = []
  const telling = tellingAliases(aliases)
  for (const [file, contents] of sources) {
    // Escapes can hide a name; everything else that matters is spelled out.
    if (
      !/modelcontextprotocol|mcp-events|\\[ux]/.test(contents) &&
      !telling.some(({ prefix }) => contents.includes(prefix))
    ) {
      continue
    }
    const own = file.startsWith(`${EVENTS_FOLDER}/`)
    for (const specifier of collectModuleSpecifiers(file, contents)) {
      const targets = targetsOf(file, specifier, aliases)
      if (!own && targets.some((target) => V2_PACKAGE.test(target))) {
        violations.push(`${file}: only ${EVENTS_FOLDER} may import ${specifier}`)
      } else if (own && targets.some((target) => V1_PACKAGE.test(target))) {
        violations.push(`${file}: use the v2 client here, not ${specifier}`)
      } else if (OUTSIDE_MAIN.test(file) && targets.some(inEventsFolder)) {
        violations.push(
          `${file}: ${EVENTS_FOLDER} runs in the main process; it cannot be imported here`
        )
      }
    }
  }
  return violations.sort()
}

export function collectMcpBoundarySources(root) {
  return globSync(SOURCE_PATTERNS, {
    cwd: root,
    exclude: ['**/node_modules/**', '**/.*/**', '**/dist/**', '**/out/**', '**/build/**']
  }).map((file) => [file.replaceAll('\\', '/'), readFileSync(path.join(root, file), 'utf8')])
}

export function main(root = process.cwd()) {
  const sources = collectMcpBoundarySources(root)
  const violations = assessMcpClientBoundary(sources, collectPathAliases(root))
  if (violations.length > 0) {
    console.error(`[mcp-client-boundary]\n${violations.join('\n')}`)
    return 1
  }
  console.log(`[mcp-client-boundary] ok; ${sources.length} files`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main()
}
