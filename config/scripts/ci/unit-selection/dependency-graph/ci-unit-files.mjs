import { existsSync, globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { defaultExclude } from 'vitest/config'

// Why one constant: the cross-version-wire job runs this directory, so a new file there runs with no list to update.
export const CROSS_VERSION_WIRE_DIR = 'tests/e2e/cross-version-wire/'

export const UNIT_INCLUDE = [
  'src/**/*.test.ts',
  'src/**/*.test.tsx',
  'config/scripts/**/*.test.ts',
  'config/scripts/**/*.test.mjs',
  'tests/tools/**/*.test.mjs',
  'tests/e2e/**/*.unit.test.ts',
  'benchmarks/kp-bench/**/*.test.mjs'
]

export const UNIT_SETUP_FILES = [
  'config/scripts/test-runtime/environment/vitest-real-agent-home-write-guard.ts',
  'config/scripts/test-runtime/environment/vitest-real-agent-cli-guard.ts',
  'config/scripts/test-runtime/environment/vitest-bun-node-builtins.ts',
  'config/scripts/test-runtime/dom/vitest-dom-setup.ts',
  'config/scripts/test-runtime/environment/vitest-host-ports-setup.ts',
  'config/scripts/test-runtime/environment/vitest-caller-identity-env-setup.ts',
  'config/scripts/test-runtime/environment/inherited-git-env-setup.ts',
  'config/scripts/test-runtime/environment/vitest-process-worker-setup.ts',
  'config/scripts/test-runtime/environment/vitest-knotportd-feature-readiness-reset.ts'
]

export const HOSTED_WORKFLOW_UNIT_FILES = [
  'config/scripts/ci/main-push-lint/ci-main-push-workflow-contract.test.mjs',
  'config/scripts/ci/pr-test-loc/pr-test-loc-hosted-publication.test.mjs',
  'config/scripts/ci/pr-test-loc/pr-test-loc-workflow-bootstrap.test.mjs'
]

export const UNIT_EXCLUDE = [
  ...defaultExclude,
  `${CROSS_VERSION_WIRE_DIR}**`,
  ...HOSTED_WORKFLOW_UNIT_FILES
]

export const FAILING_UNIT_BASELINE = 'config/unit-failing-baseline.txt'

/** The files the list names, without its comments. */
export function parseFailingUnitFiles(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/#.*/, '').trim())
    .filter(Boolean)
}

/** Test files that already fail on main, which CI shards leave out; a missing file is a stale row. */
export function readFailingUnitFiles(root = process.cwd()) {
  const files = parseFailingUnitFiles(readFileSync(join(root, FAILING_UNIT_BASELINE), 'utf8'))
  const missing = files.filter((file) => !existsSync(join(root, file)))
  if (missing.length > 0) {
    throw new Error(`${FAILING_UNIT_BASELINE} lists missing files: ${missing.join(', ')}`)
  }
  return files
}

export function discoverUnitFiles(root = process.cwd()) {
  return globSync(UNIT_INCLUDE, {
    cwd: root,
    exclude: [...UNIT_EXCLUDE, ...readFailingUnitFiles(root)]
  })
    .map((file) => file.replaceAll('\\', '/'))
    .sort()
}
