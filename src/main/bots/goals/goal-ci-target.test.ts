import { describe, expect, it, vi } from 'vitest'
import { CiTargets, ciSightingOf, failedTests, type GhJson } from './goal-ci-target'
import { ciRunOfLink, isCiTarget, runnerTroubleTarget, targetOfLink } from './goal-target'

type Job = {
  name?: string
  /** The steps that failed. */
  step?: string | string[] | null
  conclusion?: string
  tests?: string[]
  /** What GitHub says of the job itself, such as a runner it lost. */
  says?: string | string[]
  /** Its annotations as they are, in place of what the rest here says. */
  annotations?: unknown
  completedAt?: string | null
}
type Run = {
  branch?: string
  workflow?: string
  conclusion?: string
  attempt?: number
  jobs?: Record<number, Job>
}

const FAILED_AT = '2026-10-05T10:00:00Z'
const EXIT_1 = 'Process completed with exit code 1.'
const said = (message: string) => ({ annotation_level: 'failure', path: '.github', message })
const failedTest = (title: string, path = 'src/a.test.ts') => ({
  annotation_level: 'failure',
  path,
  title
})

/** A GitHub with these runs, by id or by `id/attempt`, that says how often it was asked. */
function github(runs: Record<string, Run | Error>) {
  const annotations = new Map<string, unknown>()
  const gh = vi.fn<GhJson>(async (args) => {
    if (args[0] === 'api') {
      return annotations.get(/check-runs\/(\d+)\//.exec(args[1]!)![1]!) ?? []
    }
    const attempt = args.indexOf('--attempt')
    const run = runs[attempt > 0 ? `${args[2]}/${args[attempt + 1]}` : args[2]!]
    if (!run || run instanceof Error) {
      throw run ?? new Error('HTTP 404')
    }
    const { branch = 'main', workflow = 'PR Checks', conclusion = 'failure', jobs = {} } = run
    return {
      attempt: run.attempt ?? 1,
      headBranch: branch,
      workflowName: workflow,
      conclusion,
      jobs: Object.entries(jobs).map(([id, job]) => {
        const { name = 'unit', step = 'Test', conclusion: ended = 'failure', tests = [] } = job
        annotations.set(
          id,
          job.annotations ?? [
            ...[job.says ?? EXIT_1].flat().map(said),
            ...tests.map((title) => failedTest(title))
          ]
        )
        return {
          databaseId: Number(id),
          name,
          conclusion: ended,
          ...(job.completedAt === null ? {} : { completedAt: job.completedAt ?? FAILED_AT }),
          steps: [
            { name: 'Set up job', conclusion: 'success' },
            ...[step ?? []].flat().map((name) => ({ name, conclusion: 'failure' }))
          ]
        }
      })
    }
  })
  return gh
}

const link = (run: number, job?: number): string =>
  `https://github.com/acme/api/actions/runs/${run}${job ? `/job/${job}` : ''}`
const keysOf = async (runs: Record<string, Run | Error>, links: string[]) => {
  const found = await new CiTargets(github(runs)).of(links)
  return links.map((each) => found[each]?.key)
}

const SAVED_SIZE = 'settings window > opens at the saved size'
const SIGNS_IN = 'account > signs in'
const RUNNER_LOST =
  'The hosted runner lost communication with the server. Anything in your workflow that ends it can cause this.'
const SHUT_DOWN =
  'The runner has received a shutdown signal. This can happen when the runner service is stopped.'

describe('one failure, however many runs and jobs show it', () => {
  it('has one key across runs, jobs, attempts and a matrix', async () => {
    const keys = await keysOf(
      {
        7: { jobs: { 71: { name: 'unit (macos, 1)', tests: [`${SAVED_SIZE} (12.5 ms)`] } } },
        8: { jobs: { 81: { name: 'unit (ubuntu, 3)', tests: [`${SAVED_SIZE} [1.25s]`] } } },
        '9/2': { attempt: 2, jobs: { 91: { name: 'unit', tests: [SAVED_SIZE, SAVED_SIZE] } } }
      },
      [link(7, 71), link(8), `${link(9)}/attempts/2`]
    )
    expect(new Set(keys).size).toBe(1)
    expect(keys[0]).toContain(SAVED_SIZE)
  })

  it.each([
    ['a time it waits', 'retry > tries again after 1s', 'retry > tries again after 5s'],
    ['a time in its name', 'retry > gives up (1s)', 'retry > gives up (5s)'],
    ['a time and what comes after', 'retry > waits 10ms twice', 'retry > waits 20ms twice'],
    ['an address', 'memory > reads 0x10', 'memory > reads 0x20']
  ])('is another failure for each case of one test: %s', async (_what, one, other) => {
    const [first, second] = await keysOf(
      { 7: { jobs: { 71: { tests: [one] } } }, 8: { jobs: { 81: { tests: [other] } } } },
      [link(7), link(8)]
    )
    expect(first).toContain(one)
    expect(second).toContain(other)
  })

  it.each([
    ['another test', { jobs: { 81: { tests: ['worktrees > sweeps old ones'] } } }],
    ['another branch', { branch: 'release', jobs: { 81: { tests: [SAVED_SIZE] } } }],
    ['another workflow', { workflow: 'Nightly', jobs: { 81: { tests: [SAVED_SIZE] } } }]
  ])('is not the failure of %s', async (_what, other) => {
    const keys = await keysOf({ 7: { jobs: { 71: { tests: [SAVED_SIZE] } } }, 8: other }, [
      link(7),
      link(8)
    ])
    expect(keys[0]).toBeTruthy()
    expect(keys[1]).toBeTruthy()
    expect(keys[0]).not.toBe(keys[1])
  })

  it('tells one job of a run from another by the job its link names', async () => {
    const runs = {
      7: { jobs: { 71: { tests: [SAVED_SIZE] }, 72: { name: 'e2e', tests: [SIGNS_IN] } } }
    }
    const [unit, e2e] = await keysOf(runs, [link(7, 71), link(7, 72)])
    expect(unit).toContain(SAVED_SIZE)
    expect(e2e).toContain(SIGNS_IN)
    expect(e2e).not.toContain(SAVED_SIZE)
  })

  it.each([
    ['names no test', { jobs: { 81: { step: 'Install' } } }],
    [
      'names a test in one of its jobs only',
      { jobs: { 81: { tests: [SAVED_SIZE] }, 82: { name: 'e2e' } } }
    ],
    [
      'broke as a whole',
      { jobs: { 81: { tests: Array.from({ length: 6 }, (_, index) => `suite > ${index}`) } } }
    ],
    [
      'fills a page of annotations, which may go on to another test',
      { jobs: { 81: { tests: Array.from({ length: 100 }, () => SAVED_SIZE) } } }
    ],
    [
      'broke in more jobs than one failure does',
      {
        jobs: Object.fromEntries(
          Array.from({ length: 9 }, (_, index) => [80 + index, { tests: [SAVED_SIZE] }])
        )
      }
    ]
  ])('says nothing of a run that %s, so it stays its own', async (_what, run: Run) => {
    expect(await keysOf({ 8: run }, [link(8)])).toEqual([undefined])
  })
})

describe('a run read as another attempt than the one its link names', () => {
  it('says nothing of the one it was asked for', async () => {
    const one: Run = { attempt: 1, jobs: { 81: { tests: [SAVED_SIZE] } } }
    const first = `${link(8)}/attempts/1`
    const second = `${link(8)}/attempts/2`
    const [asked, other] = await keysOf({ '8/1': one, '8/2': one }, [first, second])
    expect(asked).toContain(SAVED_SIZE)
    expect(other).toBeUndefined()
  })
})

describe('a test is only what a test runner named', () => {
  const keyOf = (annotations: unknown): Promise<string | undefined> =>
    keysOf({ 8: { jobs: { 81: { annotations } } } }, [link(8)]).then(([key]) => key)

  it.each([
    ['a type error', failedTest('TS2322', 'src/a.test.ts')],
    ['a lint rule', failedTest('no-floating-promises', 'src/a.test.ts')],
    ['a lint rule with its plugin', failedTest('typescript/no-unused-vars', 'src/a.spec.tsx')],
    ['a mark with no title', { annotation_level: 'failure', path: 'src/a.test.ts' }],
    ['a rule on the code itself', failedTest('complexity', 'src/a.ts')],
    ['a rule whose title has parts', failedTest('style > quotes', 'src/a.ts')]
  ])('and %s is none, though it says the same in the same file', async (_what, mark) => {
    expect(await keyOf([said(EXIT_1), mark])).toBeUndefined()
    // Beside a test that failed, it is a second reason.
    expect(await keyOf([said(EXIT_1), failedTest(SAVED_SIZE), mark])).toBeUndefined()
  })

  it.each([
    ['a suite and a test', failedTest('window \u203a opens', 'e2e/window.spec.ts')],
    [
      'a test of a Python file',
      failedTest('tests/test_window.py::test_opens', 'tests/test_window.py')
    ],
    ['a test of a Go file', failedTest('TestWindow/opens', 'window_test.go')],
    ['the file a test failed in', failedTest('src/a.test.ts > opens', 'src/window.ts')]
  ])('such as %s', async (_what, mark) => {
    expect(await keyOf([said(EXIT_1), mark])).toContain(mark.title)
  })
})

describe('a run no test failed in', () => {
  it.each([
    ['cancelled in the queue', { conclusion: 'cancelled', jobs: {} }],
    ['one with no job at all', { conclusion: 'startup_failure', jobs: {} }],
    ['failed with only jobs that passed', { jobs: { 81: { conclusion: 'success' } } }],
    ['one whose job failed in no step', { jobs: { 81: { step: null } } }],
    ['one a person cancelled', { jobs: { 81: { step: null, conclusion: 'cancelled' } } }],
    ['one that passed', { conclusion: 'success' }],
    ['one that still goes', { conclusion: '', jobs: { 81: { tests: [SAVED_SIZE] } } }]
  ])('is not the runners’ trouble by itself: %s', async (_how, run: Run) => {
    expect(await keysOf({ 8: run }, [link(8)])).toEqual([undefined])
  })

  it('is theirs when GitHub says so of every job, on that branch only', async () => {
    const lost = (branch: string): Run => ({
      branch,
      jobs: { 81: { step: null, says: RUNNER_LOST }, 82: { step: null, says: RUNNER_LOST } }
    })
    const about = { repo: 'acme/api', workflow: 'pr checks' }
    const [main] = await keysOf({ 8: lost('main') }, [link(8)])
    const [release] = await keysOf({ 8: lost('release') }, [link(8)])
    expect(main).toBe(runnerTroubleTarget({ ...about, branch: 'main' }))
    expect(release).toBe(runnerTroubleTarget({ ...about, branch: 'release' }))
    expect(isCiTarget(main!)).toBe(true)
    expect(
      await keysOf(
        { 8: { jobs: { 81: { step: null, says: RUNNER_LOST }, 82: { name: 'e2e' } } } },
        [link(8)]
      )
    ).toEqual([undefined])
  })
})

describe('a run that says more than one thing, or not all of it', () => {
  const lost = { step: null, says: RUNNER_LOST }

  it.each([
    ['a test failed before its runner went', { says: RUNNER_LOST, tests: [SAVED_SIZE] }],
    ['a step failed before its runner went', { says: [EXIT_1, RUNNER_LOST] }],
    ['a step failed that says nothing of how', { says: RUNNER_LOST }],
    [
      'a test failed in the job that was then cancelled',
      {
        says: 'The operation was canceled.',
        tests: [SAVED_SIZE]
      }
    ],
    [
      'its marks fill a page, and may go on to a test',
      { annotations: Array.from({ length: 100 }, () => said(RUNNER_LOST)) }
    ],
    ['its marks are no list', { annotations: { message: 'Not Found' } }],
    [
      'a step beside its tests failed too, and only says how it ended',
      { step: ['Test', 'Publish'], says: [EXIT_1, EXIT_1], tests: [SAVED_SIZE] }
    ],
    [
      'a step beside its tests failed too, and says nothing',
      { step: ['Test', 'Publish'], tests: [SAVED_SIZE] }
    ],
    [
      'its tests failed in a step that may, and another one did not',
      { says: [EXIT_1, EXIT_1], tests: [SAVED_SIZE] }
    ]
  ])('is nobody’s: %s', async (_what, job: Job) => {
    expect(await keysOf({ 8: { jobs: { 81: job } } }, [link(8)])).toEqual([undefined])
    // Nor is the run it is in, whatever its other jobs say.
    expect(await keysOf({ 8: { jobs: { 81: job, 82: lost } } }, [link(8)])).toEqual([undefined])
    expect(
      await keysOf({ 8: { jobs: { 81: job, 82: { tests: [SAVED_SIZE] } } } }, [link(8)])
    ).toEqual([undefined])
  })

  it('is the runners’ where its steps only say that they were stopped', async () => {
    const stopped = ['Process completed with exit code 143.', SHUT_DOWN]
    const [key] = await keysOf({ 8: { jobs: { 81: { says: stopped } } } }, [link(8)])
    expect(key).toBe(
      runnerTroubleTarget({ repo: 'acme/api', branch: 'main', workflow: 'pr checks' })
    )
  })

  it('is not one failure when it has as many jobs as a page, unless its link names one', async () => {
    const passed = Array.from({ length: 99 }, (_, at) => [200 + at, { conclusion: 'success' }])
    const full = { jobs: { 81: { tests: [SAVED_SIZE] }, ...Object.fromEntries(passed) } }
    const [run, job] = await keysOf({ 8: full }, [link(8), link(8, 81)])
    expect(run).toBeUndefined()
    expect(job).toContain(SAVED_SIZE)
  })

  it('goes by its own address, whichever pull request or step it was opened at', async () => {
    const bare = targetOfLink(link(8, 81))
    expect(targetOfLink(`${link(8, 81)}?pr=3#step:4:12`)).toBe(bare)
    expect(targetOfLink(link(8))).not.toBe(bare)
  })
})

it('says when a failure was, by its jobs and never by when it was read', async () => {
  const targets = new CiTargets(
    github({
      7: {
        jobs: {
          71: { tests: [SAVED_SIZE], completedAt: '2026-10-05T10:00:00Z' },
          72: { tests: [SAVED_SIZE], completedAt: '2026-10-05T10:30:00Z' }
        }
      },
      8: { jobs: { 81: { tests: [SAVED_SIZE], completedAt: null } } }
    }),
    () => Date.parse('2026-12-01T00:00:00Z')
  )
  const found = await targets.of([link(7), link(8)])
  expect(found[link(7)]?.at).toBe(Date.parse('2026-10-05T10:30:00Z'))
  // One that does not say when is not known to be the same as any other.
  expect(found[link(8)]).toBeUndefined()
  expect(ciSightingOf({ repo: 'acme/api', jobId: null }, null, new Map())).toBeNull()
})

describe('every run that shows one failure', () => {
  const at = (day: number, test = SAVED_SIZE): Run => ({
    jobs: { [day]: { tests: [test], completedAt: `2026-10-${10 + day}T00:00:00Z` } }
  })
  const pagesOf = (runs: number[]) => runs.map((run) => targetOfLink(link(run)))

  it('is given for as long as it is known, whichever of them was read first', async () => {
    let now = Date.parse('2026-10-20T00:00:00Z')
    const targets = new CiTargets(
      github({ 1: at(1), 3: at(3), 5: at(5), 8: at(8), 4: at(4, SIGNS_IN) }),
      () => now
    )
    const found = await targets.of([5, 1, 3, 8, 4].map((run) => link(run)))
    const about = (run: number) => {
      const { key, at: seenAt } = found[link(run)]!
      const { same, other } = targets.showing({ scopeKey: key, seenAt })
      return [same, other].map((pages) =>
        pages.filter((page) => !page.includes('attempts')).toSorted()
      )
    }
    expect(about(5)).toEqual([pagesOf([3, 5, 8]), pagesOf([1, 4])])
    expect(about(1)).toEqual([pagesOf([1, 3]), pagesOf([4, 5, 8])])
    expect(about(4)).toEqual([pagesOf([4]), pagesOf([1, 3, 5, 8])])
    // Of what is no failure, no run shows another.
    expect(targets.showing({ scopeKey: targetOfLink(link(5)), seenAt: now })).toEqual({
      same: [],
      other: []
    })
    now += 31 * 60_000
    expect(about(5)).toEqual([[], []])
  })
})

describe('asking GitHub', () => {
  it('reads a run once in a while, sooner where it could not', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const runs: Record<string, Run | Error> = {
      7: { jobs: { 71: { tests: [SAVED_SIZE] } } },
      8: new Error('HTTP 502')
    }
    const gh = github(runs)
    let now = 0
    const targets = new CiTargets(gh, () => now)
    const asks = async () => {
      gh.mockClear()
      const found = await targets.of([link(7), link(8), 'https://github.com/acme/api/pull/3'])
      return [gh.mock.calls.length, Object.keys(found)]
    }
    expect(await asks()).toEqual([3, [link(7)]])
    expect(await asks()).toEqual([0, [link(7)]])
    runs[8] = { jobs: { 81: { tests: [SAVED_SIZE] } } }
    now += 11 * 60_000
    expect(await asks()).toEqual([2, [link(7), link(8)]])
    // Run again, the same run may end another way.
    now += 21 * 60_000
    runs[7] = { conclusion: 'success' }
    expect(await asks()).toEqual([1, [link(8)]])
    expect(warned).toHaveBeenCalledOnce()
    warned.mockRestore()
  })

  it('holds nothing back for what it read too long ago', async () => {
    let now = 0
    const targets = new CiTargets(
      github({ 7: { jobs: { 71: { tests: [SAVED_SIZE] } } } }),
      () => now
    )
    await targets.of([link(7)])
    now += 29 * 60_000
    expect(Object.keys(targets.already([link(7)]))).toEqual([link(7)])
    now += 2 * 60_000
    expect(targets.already([link(7)])).toEqual({})
  })

  it('knows the newest attempt by its number too, and asks for no more of it', async () => {
    const gh = github({ 7: { attempt: 2, jobs: { 71: { tests: [SAVED_SIZE] } } } })
    const targets = new CiTargets(gh)
    const { [link(7)]: newest } = await targets.of([link(7)])
    gh.mockClear()
    const named = [`${link(7)}/attempts/2`, `${link(7)}/attempts/1`]
    expect(targets.already(named)).toEqual({ [named[0]!]: newest })
    expect(gh).not.toHaveBeenCalled()
  })

  it('takes each attempt of a run for itself', async () => {
    const [first, second, latest] = await keysOf(
      {
        '7/1': { jobs: { 71: { tests: [SAVED_SIZE] } } },
        '7/2': { attempt: 2, jobs: { 72: { tests: [SIGNS_IN] } } },
        7: { attempt: 3, conclusion: 'success' }
      },
      [`${link(7)}/attempts/1`, `${link(7)}/attempts/2`, link(7)]
    )
    expect(first).toContain(SAVED_SIZE)
    expect(second).toContain(SIGNS_IN)
    expect(latest).toBeUndefined()
  })

  it('answers from what it knows without asking', async () => {
    const gh = github({ 7: { jobs: { 71: { tests: [SAVED_SIZE] } } } })
    const targets = new CiTargets(gh)
    expect(targets.already([link(7)])).toEqual({})
    expect(gh).not.toHaveBeenCalled()
    await targets.of([link(7)])
    gh.mockClear()
    expect(Object.keys(targets.already([link(7), link(8)]))).toEqual([link(7)])
    expect(gh).not.toHaveBeenCalled()
  })

  it('asks for no more runs at once than it may', async () => {
    const gh = github({})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await new CiTargets(gh).of(
      [1, 2, 3, 4].map((run) => link(run)),
      2
    )
    expect(gh).toHaveBeenCalledTimes(2)
    vi.restoreAllMocks()
  })
})

it('takes only a run’s own address for one', () => {
  expect(ciRunOfLink('https://www.github.com/Acme/api/actions/runs/7/job/70?pr=3')).toEqual({
    repo: 'acme/api',
    runId: '7',
    attempt: null,
    jobId: '70'
  })
  expect(ciRunOfLink('https://github.com/acme/api/actions/runs/7/attempts/2')?.attempt).toBe('2')
  for (const other of [
    'https://github.com/acme/api/actions',
    'https://github.com/acme/api/actions/workflows/ci.yml',
    'https://github.example/acme/api/actions/runs/7'
  ]) {
    expect(ciRunOfLink(other)).toBeNull()
  }
})

it('takes tests only from annotations that name a file', () => {
  expect(
    failedTests([
      {
        annotation_level: 'failure',
        path: 'src/b.test.ts',
        title: 'notes > saves\u001B[31m twice'
      },
      { annotation_level: 'warning', path: 'src/b.test.ts', title: 'notes > is slow' },
      {
        annotation_level: 'failure',
        path: '.github',
        title: 'Process completed with exit code 1.'
      },
      'nonsense'
    ])
  ).toEqual(['src/b.test.ts notes > saves twice'])
  expect(failedTests(null)).toEqual([])
})
