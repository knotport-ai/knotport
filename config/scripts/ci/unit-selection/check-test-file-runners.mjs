#!/usr/bin/env node
// Static gate: a checked-in test file that no runner collects passes vacuously, so every one must be collected.

import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import ts from 'typescript-api'
import { defaultExclude } from 'vitest/config'
import {
  CROSS_VERSION_WIRE_DIR,
  HOSTED_WORKFLOW_UNIT_FILES,
  UNIT_EXCLUDE,
  UNIT_INCLUDE
} from './dependency-graph/ci-unit-files.mjs'

const TEST_FILE_NAME = /\.(?:test|spec|e2e|bench)\.[cm]?[jt]sx?$/

// Mirror literals must appear in runner sources; list manual rows each run so their lack of CI remains visible.
const MAC_NODE_TESTS = [
  'config/scripts/desktop-distribution/runtime-verification/verify-packaged-macos-node-pty.test.cjs',
  'config/scripts/release/publication/verify-public-mac-artifacts.mjs',
  'config/scripts/release/publication/verify-public-mac-update-lifecycle.mjs'
]
const MAC_BUN_TEST = 'config/scripts/release/publication/verify-public-mac-update.mjs'

const NON_UNIT_TEST_RUNNERS = [
  {
    name: 'public macOS packaging and updates (pnpm test:public-mac)',
    manual: true,
    include: [...MAC_NODE_TESTS, MAC_BUN_TEST],
    sources: ['package.json'],
    mirrors: [
      `"test:public-mac": "node --experimental-transform-types --test --test-concurrency=1 ${MAC_NODE_TESTS.join(' ')} && bun test ./${MAC_BUN_TEST}"`
    ]
  },
  {
    name: 'Playwright e2e',
    include: ['tests/e2e/**/*.spec.ts'],
    sources: ['tests/playwright.config.ts'],
    mirrors: ["testDir: './e2e'", "testMatch: '**/*.spec.ts'"]
  },
  {
    name: 'layout owner switch-on Playwright',
    include: ['tests/layout-owner-e2e/**/*.spec.ts'],
    sources: ['tests/layout-owner-playwright.config.ts'],
    mirrors: ["testDir: './layout-owner-e2e'", "testMatch: '**/*.spec.ts'"]
  },
  {
    name: 'component fixtures Playwright',
    include: ['tests/component-fixtures/**/*.spec.ts'],
    exclude: [
      'tests/component-fixtures/click-stability.spec.ts',
      'tests/component-fixtures/settings-async.spec.ts'
    ],
    sources: ['tests/component-fixtures/playwright.config.ts'],
    mirrors: [
      "testDir: '.'",
      "testMatch: '*.spec.ts'",
      "testIgnore: ['click-stability.spec.ts', 'settings-async.spec.ts']"
    ]
  },
  {
    name: 'settings navigation Playwright (tests/component-fixtures/playwright.settings-navigation.config.ts)',
    manual: true,
    include: [
      'tests/component-fixtures/settings-navigation.frames.ts',
      'tests/component-fixtures/click-stability.spec.ts',
      'tests/component-fixtures/settings-async.spec.ts'
    ],
    sources: ['tests/component-fixtures/playwright.settings-navigation.config.ts'],
    mirrors: [
      "testMatch: ['settings-navigation.frames.ts', 'click-stability.spec.ts', 'settings-async.spec.ts']"
    ]
  },
  {
    name: 'computer-use e2e',
    include: ['tests/e2e/desktop/computer-use/computer-*.e2e.ts'],
    sources: ['tests/e2e/vitest.config.ts'],
    mirrors: ["'tests/e2e/desktop/computer-use/computer-*.e2e.ts'"]
  },
  {
    name: 'bot automation eval (pnpm eval:bot-automations)',
    manual: true,
    include: ['src/cli/bot-automation-eval/*.eval.ts'],
    sources: ['config/vitest.bot-automation-eval.config.ts'],
    mirrors: ["'src/cli/bot-automation-eval/*.eval.ts'"]
  },
  {
    name: 'bot orchestration eval (pnpm eval:bot-orchestration)',
    manual: true,
    include: ['src/cli/bot-orchestration-eval/*.eval.ts'],
    sources: ['config/vitest.bot-orchestration-eval.config.ts'],
    mirrors: ["'src/cli/bot-orchestration-eval/*.eval.ts'"]
  },
  {
    name: 'kp-ui benchmark eval (pnpm eval:kp-ui)',
    manual: true,
    include: ['src/cli/kp-ui-benchmark-eval/*.eval.ts'],
    sources: ['config/vitest.kp-ui-benchmark-eval.config.ts'],
    mirrors: ["'src/cli/kp-ui-benchmark-eval/*.eval.ts'"]
  },
  {
    name: 'bots chat-tree bench (node tests/tools/benchmarks/bot-chat-tree/bot-chat-tree-bench.mjs)',
    manual: true,
    include: ['tests/tools/benchmarks/bot-chat-tree/*-benchmark.ts'],
    sources: ['tests/tools/benchmarks/bot-chat-tree/vitest.bot-chat-tree-bench.config.ts'],
    mirrors: ["'tests/tools/benchmarks/bot-chat-tree/bot-chat-tree-notices-benchmark.ts'"]
  },
  {
    name: 'mobile',
    include: ['mobile/src/**/*.test.ts', 'mobile/src/**/*.test.tsx', 'mobile/scripts/**/*.test.ts'],
    sources: ['mobile/vitest.config.ts'],
    mirrors: [
      'root: import.meta.dirname',
      "'src/**/*.test.ts', 'src/**/*.test.tsx', 'scripts/**/*.test.ts'"
    ]
  }
]

const DEDICATED_UNIT_FILES = UNIT_EXCLUDE.filter(
  (glob) => !defaultExclude.includes(glob) && !HOSTED_WORKFLOW_UNIT_FILES.includes(glob)
)

const DEDICATED_UNIT_RUNNER = {
  // Why mirrors: an excluded entry without a workflow owner would silently leave CI.
  name: 'dedicated unit jobs (UNIT_EXCLUDE)',
  include: DEDICATED_UNIT_FILES,
  within: UNIT_INCLUDE,
  sources: ['.github/workflows/pr.yml', '.github/workflows/unit-tests.yml'],
  mirrors: DEDICATED_UNIT_FILES.map((glob) => glob.replace(/\*\*$/, ''))
}

const CROSS_VERSION_CONFIG = 'config/vitest.cross-version-wire.config.mjs'
const CROSS_VERSION_SCRIPT = 'test:cross-version-wire'
const NETWORK_CLI_ROOT = 'packages/knotport-network-cli'
const NETWORK_CLI_TEST_FILES = 'tests/*.test.mjs'
const NETWORK_CLI_BUILD =
  "tsc -p tsconfig.json && node -e \"import('node:fs').then(fs => fs.chmodSync('dist/bin.js', 0o755))\""

export const TEST_RUNNERS = [
  { name: 'unit (config/vitest.config.ts)', include: UNIT_INCLUDE, exclude: UNIT_EXCLUDE },
  ...NON_UNIT_TEST_RUNNERS,
  {
    name: 'hosted workflow contracts (pnpm test:hosted-workflow-contracts)',
    manual: true,
    include: HOSTED_WORKFLOW_UNIT_FILES,
    sources: ['config/vitest.hosted-workflow-contracts.config.mjs', 'package.json'],
    mirrors: [
      'include: HOSTED_WORKFLOW_UNIT_FILES',
      '"test:hosted-workflow-contracts": "vitest run --config config/vitest.hosted-workflow-contracts.config.mjs"'
    ]
  }
]

function networkCliTestRunner(root) {
  const manifest = path.join(root, NETWORK_CLI_ROOT, 'package.json')
  const { scripts } = JSON.parse(readFileSync(manifest, 'utf8'))
  if (
    ['prebuild', 'postbuild', 'pretest', 'posttest'].some((name) =>
      Object.hasOwn(scripts ?? {}, name)
    )
  ) {
    throw new Error('package.json must keep the network CLI build and test lifecycle explicit')
  }
  if (scripts?.build !== NETWORK_CLI_BUILD) {
    throw new Error(
      'package.json must build the network CLI with its TypeScript project and executable entry'
    )
  }
  if (scripts?.test !== `npm run build && node --test ${NETWORK_CLI_TEST_FILES}`) {
    throw new Error(
      `package.json must run the network CLI build and node --test ${NETWORK_CLI_TEST_FILES}`
    )
  }
  return {
    name: `network CLI (npm test in ${NETWORK_CLI_ROOT})`,
    manual: true,
    include: [`${NETWORK_CLI_ROOT}/${NETWORK_CLI_TEST_FILES}`],
    exclude: defaultExclude
  }
}

export async function resolveTestRunners(
  root,
  workflowExists = (file) => Boolean(lstatSync(path.join(root, file), { throwIfNoEntry: false }))
) {
  const runners = [...TEST_RUNNERS]
  const problems = []
  try {
    runners.push(networkCliTestRunner(root))
  } catch (error) {
    problems.push(`network CLI runner: ${error.message}`)
  }

  // Preserve workflow ownership and its drift checks in checkouts which have either workflow.
  if (DEDICATED_UNIT_RUNNER.sources.some(workflowExists)) {
    return { runners: [...runners, DEDICATED_UNIT_RUNNER], problems }
  }

  try {
    const { scripts } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
    if (scripts?.[CROSS_VERSION_SCRIPT] !== `vitest run --config ${CROSS_VERSION_CONFIG}`) {
      throw new Error(`package.json must map ${CROSS_VERSION_SCRIPT} to ${CROSS_VERSION_CONFIG}`)
    }
    const { default: config } = await import(
      pathToFileURL(path.join(root, CROSS_VERSION_CONFIG)).href
    )
    const include = config?.test?.include
    if (
      !Array.isArray(include) ||
      include.length !== 1 ||
      include[0] !== `${CROSS_VERSION_WIRE_DIR}**/*.unit.test.ts` ||
      config.root !== undefined ||
      ['dir', 'exclude', 'includeSource', 'projects', 'root'].some((key) => key in config.test)
    ) {
      throw new Error(
        `${CROSS_VERSION_CONFIG} must select cross-version unit tests with the default root and exclusions`
      )
    }
    return {
      runners: [
        ...runners,
        {
          name: `cross-version wire (pnpm ${CROSS_VERSION_SCRIPT})`,
          manual: true,
          include,
          within: UNIT_INCLUDE,
          exclude: defaultExclude
        }
      ],
      problems
    }
  } catch (error) {
    return { runners, problems: [...problems, `cross-version wire runner: ${error.message}`] }
  }
}

const CODE_FILE = /\.[cm]?[jt]sx?$/
const TEST_FRAMEWORK_IMPORT = /\bfrom\s+['"](?:vitest|node:test|@playwright\/test|bun:test)['"]/
const TEST_REGISTRATION =
  /^\s*(?:describe|it|test|suite|bench)(?:\.\w+)*(?:\([^)]*\))?\s*\(\s*[`'"]/m

export function isTestLike(file, source) {
  return (
    TEST_FILE_NAME.test(file) ||
    (TEST_FRAMEWORK_IMPORT.test(source) && TEST_REGISTRATION.test(source))
  )
}

export function findRunnerDrift(runners, readSource) {
  const problems = []
  for (const { name, sources = [], mirrors = [] } of runners) {
    const texts = sources.map((source) => [source, readSource(source)])
    for (const [source, text] of texts) {
      if (text === null) {
        problems.push(`${name}: ${source} is missing`)
      }
    }
    const combined = texts.map(([, text]) => text ?? '').join('\n')
    for (const literal of mirrors) {
      if (!combined.includes(literal)) {
        problems.push(`${name}: ${sources.join(', ')} do not contain ${JSON.stringify(literal)}`)
      }
    }
  }
  return problems
}

function collects({ include, within = include, exclude = [] }, file) {
  const matches = (glob) => path.matchesGlob(file, glob)
  return include.some(matches) && within.some(matches) && !exclude.some(matches)
}

// Vite's default resolve.extensions, in its order; the unit config's aliases.
const RESOLVE_EXTENSIONS = ['.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.json']
const TS_SOURCE_TWINS = {
  '.js': ['.ts', '.tsx'],
  '.jsx': ['.tsx'],
  '.mjs': ['.mts'],
  '.cjs': ['.cts']
}
const IMPORT_ALIASES = [
  ['@renderer/', 'src/renderer/src/'],
  ['@/', 'src/renderer/src/']
]

// Why not ci-unit-dependency-graph: it keeps every plausible candidate, which cannot prove a run.
export function resolveRuntimeImport(importer, specifier, files) {
  const alias = IMPORT_ALIASES.find(([prefix]) => specifier.startsWith(prefix))
  const base = alias
    ? alias[1] + specifier.slice(alias[0].length)
    : specifier.startsWith('.')
      ? path.posix.join(path.posix.dirname(importer), specifier)
      : null
  if (base === null) {
    return null
  }
  const extension = path.posix.extname(base)
  const stem = base.slice(0, base.length - extension.length)
  const candidates = [
    base,
    ...(TS_SOURCE_TWINS[extension] ?? []).map((twin) => stem + twin),
    ...RESOLVE_EXTENSIONS.map((suffix) => base + suffix),
    ...RESOLVE_EXTENSIONS.map((suffix) => `${base}/index${suffix}`)
  ]
  return candidates.find((candidate) => files.has(candidate)) ?? null
}

const TYPESCRIPT_FILE = /\.[cm]?tsx?$/
const TRANSPILE_OPTIONS = {
  module: ts.ModuleKind.ESNext,
  target: ts.ScriptTarget.ESNext,
  jsx: ts.JsxEmit.Preserve
}

function importsOf(file, source, files) {
  return ts
    .preProcessFile(source, true, true)
    .importedFiles.map(({ fileName }) => resolveRuntimeImport(file, fileName, files))
    .filter((resolved) => resolved !== null)
}

// Transpile to match Vitest erasure of type-only/unused/typeof-import edges; verbatimModuleSyntax would add conservative false failures.
function runtimeImportsOf(file, source, files) {
  if (!TYPESCRIPT_FILE.test(file)) {
    return importsOf(file, source, files)
  }
  const { outputText } = ts.transpileModule(source, {
    fileName: file,
    compilerOptions: TRANSPILE_OPTIONS,
    reportDiagnostics: false
  })
  return importsOf(file, outputText, files)
}

// A suite module (e.g. `Foo.case.spec.tsx`) is collected when a selected entry file imports it.
export function findUncollectedTestFiles(sources, runners) {
  const files = new Set(sources.keys())
  const selected = new Set(
    [...files].filter((file) => runners.some((runner) => collects(runner, file)))
  )
  const candidates = [...files].filter(
    (file) => !selected.has(file) && isTestLike(file, sources.get(file))
  )
  // Only source edges reaching candidate tests need slower transpilation; other edges cannot collect them.
  const importers = new Map()
  for (const file of files) {
    for (const imported of importsOf(file, sources.get(file), files)) {
      importers.set(imported, (importers.get(imported) ?? new Set()).add(file))
    }
  }
  const reachesCandidate = new Set(candidates)
  for (const file of reachesCandidate) {
    for (const importer of importers.get(file) ?? []) {
      reachesCandidate.add(importer)
    }
  }
  const collected = new Set([...selected].filter((file) => reachesCandidate.has(file)))
  for (const file of collected) {
    for (const imported of runtimeImportsOf(file, sources.get(file), files)) {
      if (reachesCandidate.has(imported)) {
        collected.add(imported)
      }
    }
  }
  return candidates.filter((file) => !collected.has(file))
}

function trackedCodeSources(root) {
  // Why git: worktrees and build output nest under the checkout, and only committed files matter.
  const stdout = execFileSync('git', ['ls-files', '-z'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024
  })
  return new Map(
    stdout
      .split('\0')
      .filter((file) => CODE_FILE.test(file) && !file.split('/').includes('node_modules'))
      .map((file) => [file, readFileSync(path.join(root, file), 'utf8')])
  )
}

async function main(root) {
  const { runners, problems } = await resolveTestRunners(root)
  const drift = findRunnerDrift(runners, (file) => {
    try {
      return readFileSync(path.join(root, file), 'utf8')
    } catch {
      return null
    }
  })
  const sources = trackedCodeSources(root)
  const uncollected = findUncollectedTestFiles(sources, runners)
  drift.unshift(...problems)
  for (const problem of drift) {
    console.error(`Runner list is out of date: ${problem}`)
  }
  for (const file of uncollected) {
    console.error(`No test runner collects ${file}`)
  }
  if (drift.length > 0 || uncollected.length > 0) {
    console.error(
      'Rename the file to a collected pattern, import it from a collected entry, or add its runner to TEST_RUNNERS in config/scripts/ci/unit-selection/check-test-file-runners.mjs.'
    )
    return 1
  }
  for (const runner of runners.filter(({ manual }) => manual)) {
    const files = [...sources.keys()].filter((file) => collects(runner, file))
    console.log(`Manual only, no CI job: ${runner.name}: ${files.join(', ')}`)
  }
  console.log('Every checked-in test file is collected by a test runner.')
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.cwd())
}
