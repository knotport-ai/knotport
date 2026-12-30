// What GitHub says in a journey: of one pull request, issue or Actions run by its number, and in the lists a
// goal reads.
import { journeyEdges } from './goal-journey-host.test-fixture'

/** A pull request or issue that was merged or closed at a time. */
export function closedOnGitHub(
  repo: string,
  number: number,
  at = Date.now(),
  { merged = false }: { merged?: boolean } = {}
): void {
  journeyEdges.githubAnswers.set(`${repo}/issues/${number}`, {
    number,
    state: 'closed',
    closed_at: new Date(at).toISOString(),
    ...(merged ? { pull_request: { merged_at: new Date(at).toISOString() } } : {})
  })
}

/** An Actions run with one job that failed at a time. `tests` are the ones its annotations name;
 *  `lostRunner`, that they say its runner went away. Returns the job's address. */
export function runFailed(
  repo: string,
  run: number,
  {
    branch = 'main',
    workflow = 'CI',
    job = 'unit',
    step = 'Test',
    tests = [],
    conclusion = 'failure',
    lostRunner = false,
    at = Date.now()
  }: {
    branch?: string
    workflow?: string
    job?: string
    step?: string | null
    tests?: string[]
    conclusion?: string
    lostRunner?: boolean
    at?: number
  } = {}
): string {
  const jobId = run * 10
  journeyEdges.githubAnswers.set(`${repo}/runs/${run}`, {
    attempt: 1,
    headBranch: branch,
    workflowName: workflow,
    conclusion,
    jobs: [
      {
        databaseId: jobId,
        name: job,
        conclusion,
        completedAt: new Date(at).toISOString(),
        steps: step === null ? [] : [{ name: step, conclusion: 'failure' }]
      }
    ]
  })
  journeyEdges.githubAnswers.set(`${repo}/check-runs/${jobId}/annotations`, [
    ...(lostRunner
      ? [
          {
            annotation_level: 'failure',
            path: '.github',
            message: 'The self-hosted runner lost communication with the server.'
          }
        ]
      : []),
    ...tests.map((title) => ({ annotation_level: 'failure', path: 'src/a.test.ts', title }))
  ])
  return `https://github.com/${repo}/actions/runs/${run}/job/${jobId}`
}

const iso = (at: number): string => new Date(at).toISOString()

function addRow(place: string, row: Record<string, unknown>): void {
  journeyEdges.github.set(place, [...(journeyEdges.github.get(place) ?? []), row])
}

export function pullOpened(repo: string, number: number, title: string, at = Date.now()): void {
  addRow(`${repo}/pulls`, {
    number,
    title,
    html_url: `https://github.com/${repo}/pull/${number}`,
    state: 'open',
    created_at: iso(at),
    updated_at: iso(at),
    user: { login: 'dev' }
  })
}

let checks = 0
export function checkFailed(repo: string, name: string, sha: string, at = Date.now()): void {
  checks += 1
  addRow(`${repo}/checks`, {
    id: checks,
    name,
    html_url: `https://github.com/${repo}/actions/runs/${checks}`,
    head_sha: sha,
    conclusion: 'failure',
    completed_at: iso(at)
  })
}
