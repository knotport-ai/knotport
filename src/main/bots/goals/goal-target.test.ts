import { describe, expect, it } from 'vitest'
import { itemLinksOf } from './goal-open-item'
import {
  ciFailureTarget,
  githubNumberOf,
  isCiTarget,
  isOneThing,
  repoOfTarget,
  runnerTroubleTarget,
  targetKey,
  targetLabel,
  targetLabels,
  targetOfItemLink,
  targetOfLink
} from './goal-target'

const ISSUE = 'https://github.com/acme/api/issues/15'
const FAILURE = ciFailureTarget({
  repo: 'acme/api',
  branch: 'main',
  workflow: 'ci',
  signature: 'src/a.test.ts opens at the saved size'
})
const RUNNERS = runnerTroubleTarget({ repo: 'acme/api', branch: 'main', workflow: 'ci' })

describe('what a link is about', () => {
  it.each([
    ['in any case', 'https://github.com/Acme/API/issues/15'],
    ['at www', 'https://www.github.com/acme/api/issues/15'],
    ['at a comment', `${ISSUE}#issuecomment-9`],
    ['with a query', `${ISSUE}?notification=1`]
  ])('is one issue %s', (_how, link) => {
    expect(targetOfLink(link)).toBe(targetOfLink(ISSUE))
  })

  it('is one pull request on any of its pages, and never the issue of that number', () => {
    const pull = targetOfLink('https://github.com/acme/api/pull/15')
    expect(targetOfLink('https://github.com/acme/api/pull/15/files?w=1')).toBe(pull)
    expect(pull).not.toBe(targetOfLink(ISSUE))
  })

  it.each([
    ['another number', 'https://github.com/acme/api/issues/150'],
    ['another repository', 'https://github.com/acme/web/issues/15'],
    ['another host', 'https://github.example/acme/api/issues/15'],
    ['plain http', 'http://github.com/acme/api/issues/15']
  ])('is another thing with %s', (_how, link) => {
    expect(targetOfLink(link)).not.toBe(targetOfLink(ISSUE))
  })

  it('is a Linear issue whatever its title says, and nothing for what is no address', () => {
    expect(targetOfLink('https://linear.app/acme/issue/ENG-4/old-title')).toBe(
      targetOfLink('https://linear.app/acme/issue/ENG-4/new-title')
    )
    expect(targetOfLink('see the thread')).toBeNull()
  })

  it.each([
    ['a script', 'javascript:alert(1)'],
    ['a file', 'file:///etc/hosts'],
    ['an app’s own address', 'slack://channel?id=C1'],
    ['an address with a token', 'https://example.com/report?access_token=abc123'],
    ['an address with a password', 'https://kim:hunter2@example.com/report']
  ])('is nothing for %s', (_what, link) => {
    expect(targetOfLink(link)).toBeNull()
    expect(itemLinksOf({ links: [link], othersLinks: [], linksWeak: false })).toEqual([])
  })
})

describe('one thing, or the place many things are in', () => {
  it.each([
    ['an issue', targetOfLink(ISSUE), true],
    ['a commit', targetOfLink('https://github.com/acme/api/commit/abc123'), true],
    ['a run', targetOfLink('https://github.com/acme/api/actions/runs/7'), true],
    ['a failing test', FAILURE, true],
    ['the runners of a workflow', RUNNERS, true],
    ['a page', targetOfLink('https://example.com/post/4'), true],
    ['a repository', targetOfLink('https://github.com/acme/api'), false],
    ['its list of pull requests', targetOfLink('https://github.com/acme/api/pulls'), false],
    ['a branch', targetOfLink('https://github.com/acme/api/tree/main'), false],
    ['a site', targetOfLink('https://example.com/'), false],
    ['a goal’s repository', targetKey('repo', 'acme/api'), false],
    ['a channel', targetKey('slack', 'C1'), false],
    ['nothing', null, false],
    ['a key no version wrote', 'api', false],
    ['a key cut short', '["github","acme', false]
  ])('%s', (_what, key, one) => {
    expect(isOneThing(key)).toBe(one)
  })
})

it('reads a key back: its number, its repository and its name', () => {
  const issue = targetOfLink(ISSUE)!
  expect(githubNumberOf(issue)).toEqual({ repo: 'acme/api', number: 15 })
  expect(githubNumberOf(FAILURE)).toBeNull()
  expect([issue, FAILURE, targetOfLink('https://example.com/post')!].map(repoOfTarget)).toEqual([
    'acme/api',
    'acme/api',
    null
  ])
  expect(targetLabel(issue)).toBe('acme/api#15')
  expect([issue, FAILURE, RUNNERS].map(isCiTarget)).toEqual([false, true, true])
})

it('names a failing test, and none of the runs that show it', () => {
  const run = targetOfLink('https://github.com/acme/api/actions/runs/7/job/70')!
  expect(targetLabels([run, FAILURE])).toEqual([
    'acme/api main ci src/a.test.ts opens at the saved size'
  ])
  // Without a failure it is known by, the run is all there is to say.
  expect(targetLabels([run])).toEqual(['acme/api actions/runs/7/job/70'])
})

it('finds an item by its links, whichever kind they were stored as', () => {
  const pull = targetOfLink('https://github.com/acme/api/pull/12')
  expect(targetOfItemLink({ kind: 'pr', ref: 'Acme/api#12' })).toBe(pull)
  expect(targetOfItemLink({ kind: 'url', ref: 'https://github.com/acme/api/pull/12/files' })).toBe(
    pull
  )
  expect(targetOfItemLink({ kind: 'file', ref: '/work/notes.md' })).toBeNull()
  expect(
    itemLinksOf({
      links: [
        'https://github.com/acme/api/pull/12/files',
        'https://github.com/acme/api/pull/12',
        ISSUE,
        'https://github.com/acme/api/issues/16',
        'not an address'
      ],
      othersLinks: ['https://github.com/acme/api/issues/16'],
      linksWeak: false
    })
  ).toEqual([
    { kind: 'pr', ref: 'acme/api#12' },
    { kind: 'url', ref: ISSUE }
  ])
})
