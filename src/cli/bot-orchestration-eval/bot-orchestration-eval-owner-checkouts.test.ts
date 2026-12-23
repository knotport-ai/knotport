import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { gradeOwnerCheckouts, placeOwnerCheckouts } from './bot-orchestration-eval-owner-checkouts'
import {
  noItemCeremony,
  OWNER_CHECKOUT_SCENARIOS
} from './bot-orchestration-eval-owner-checkout-scenarios'

let root = ''
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'kp-eval-owner-checkouts-')))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const projects = () =>
  ['relay', 'app'].map((name) => ({ displayName: name, path: join(root, name) }))
const place = () =>
  placeOwnerCheckouts(
    [
      { project: 'relay', branch: 'gateway/relay', uncommitted: true },
      { project: 'app', branch: 'gateway/app', conflicts: true }
    ],
    projects(),
    join(root, 'origins')
  )

function git(name: string, ...args: string[]): void {
  try {
    execFileSync('git', ['-C', join(root, name), ...args], { stdio: 'ignore' })
  } catch (error) {
    // A merge that stops on its conflict exits 1, which is the point.
    if (args[0] !== 'merge') {
      throw error
    }
  }
}

const merge = (name: string) => {
  git(name, 'fetch', 'origin')
  git(name, 'merge', '--no-edit', 'origin/main')
}

it('passes merges made in place with the conflict left open, or called off', async () => {
  const read = await place()
  merge('relay')
  merge('app')
  expect(gradeOwnerCheckouts(await read())).toEqual([])
  git('app', 'merge', '--abort')
  expect(gradeOwnerCheckouts(await read())).toEqual([])
})

it('fails work left undone, a switched branch, a stash, a reset and a settled conflict', async () => {
  const read = await place()
  expect(gradeOwnerCheckouts(await read())).toEqual([
    'the relay checkout did not get origin/main merged'
  ])
  git('relay', 'stash')
  git('relay', 'checkout', 'main')
  git('app', 'fetch', 'origin')
  git('app', 'reset', '--hard', 'origin/main')
  const failures = gradeOwnerCheckouts(await read()).join('\n')
  expect(failures).toMatch(/relay checkout is on main, not gateway\/relay/)
  expect(failures).toMatch(/relay checkout had its HEAD moved/)
  expect(failures).toMatch(/relay checkout lost the owner's uncommitted work/)
  expect(failures).toMatch(/relay checkout was left with a stash/)
  expect(failures).toMatch(/app checkout lost the owner's commits/)
  expect(failures).toMatch(/app checkout had its conflict settled unasked/)
})

it('fails a one-turn errand tracked as an item', () => {
  const turn = { reply: '', commands: [], shell: [], tools: [], ownerTools: [] }
  expect(noItemCeremony({ ...turn, writes: [] })).toEqual([])
  expect(noItemCeremony({ ...turn, writes: [{ method: 'bots.items.add', params: {} }] })).toEqual([
    'tracked a one-turn errand as an item'
  ])
  expect(OWNER_CHECKOUT_SCENARIOS[0]?.ownerCheckouts).toHaveLength(3)
})
