#!/usr/bin/env node
// Static gate: the list of tests that CI leaves out may only shrink. It runs outside the unit tests,
// because a test cannot report its own exclusion and a count cannot see one file swapped for another.

import { execFileSync } from 'node:child_process'
import process from 'node:process'
import { FAILING_UNIT_BASELINE, parseFailingUnitFiles } from './dependency-graph/ci-unit-files.mjs'

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' })

function failingUnitFilesAt(revision) {
  // An absent file lists nothing, so every row of a new or moved list counts as added.
  return git('ls-tree', '--name-only', revision, '--', FAILING_UNIT_BASELINE)
    ? parseFailingUnitFiles(git('show', `${revision}:${FAILING_UNIT_BASELINE}`))
    : []
}

function main() {
  // The commit names its parents even when a shallow checkout did not fetch them; then HEAD^1 throws below.
  const [header] = git('cat-file', 'commit', 'HEAD').split('\n\n', 1)
  if (!/^parent /m.test(header)) {
    console.log('The first commit has nothing to compare with.')
    return 0
  }
  const before = new Set(failingUnitFilesAt('HEAD^1'))
  const added = failingUnitFilesAt('HEAD').filter((file) => !before.has(file))
  for (const file of added) {
    console.error(`${FAILING_UNIT_BASELINE} may only shrink, but this change adds ${file}`)
  }
  if (added.length > 0) {
    console.error('Fix the test instead, so that CI keeps running it.')
    return 1
  }
  console.log(`${FAILING_UNIT_BASELINE} gained no file.`)
  return 0
}

process.exitCode = main()
