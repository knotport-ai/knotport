import { expect, it } from 'vitest'
import {
  combineTaskBoardReads,
  settleEachTaskBoardRead,
  taskBoardPendingColumns,
  type TaskBoardReadState,
  type TaskBoardSourceLoad
} from './task-board-load'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
const pending = (loads: readonly TaskBoardSourceLoad[]) => taskBoardPendingColumns(loads)
const ALL = new Set(['todo', 'in-progress', 'needs-you', 'in-review', 'done'])

it('reports each read as it settles while another never answers', async () => {
  // Three sources' open-work reads (GitHub, GitLab, Linear) and GitHub's Done read; GitLab never answers.
  const github = deferred<string>()
  const gitlab = deferred<string>()
  const linear = deferred<string>()
  const githubDone = deferred<string>()
  const reads: TaskBoardReadState[] = ['waiting', 'waiting', 'waiting', 'waiting']
  const loads = (): TaskBoardSourceLoad[] => [
    { open: reads[0], done: reads[3] },
    { open: reads[1], done: reads[1] },
    { open: reads[2], done: 'answered' }
  ]
  const settled: number[] = []
  void settleEachTaskBoardRead(
    [github.promise, gitlab.promise, linear.promise, githubDone.promise],
    (index, outcome) => {
      settled.push(index)
      reads[index] = outcome.status === 'fulfilled' ? 'answered' : 'failed'
    }
  )
  expect(pending(loads())).toEqual(ALL)

  linear.reject(new Error('offline'))
  await flush()
  github.resolve('rows')
  await flush()
  // GitHub's and Linear's columns settled, but GitLab still feeds every column, so all hold skeletons.
  expect(settled).toEqual([2, 0])
  expect(reads[2]).toBe('failed')
  expect(pending(loads())).toEqual(ALL)

  // Without the silent source, the slow Done read reserves only Done.
  reads[1] = 'answered'
  expect(pending(loads())).toEqual(new Set(['done']))
  githubDone.resolve('rows')
  await flush()
  expect(settled).toEqual([2, 0, 3])
  expect(pending(loads())).toEqual(new Set([]))
})

it('never holds skeletons for a read that shows cached rows', () => {
  expect(pending([{ open: 'cached', done: 'cached' }])).toEqual(new Set([]))
  expect(pending([{ open: 'cached', done: 'waiting' }])).toEqual(new Set(['done']))
  expect(pending([{ open: 'failed', done: 'answered' }])).toEqual(new Set([]))
})

it('combines reads with waiting first, then cached, then failed', () => {
  expect(combineTaskBoardReads([])).toBe('answered')
  expect(combineTaskBoardReads(['answered', 'failed'])).toBe('failed')
  expect(combineTaskBoardReads(['failed', 'cached', 'answered'])).toBe('cached')
  expect(combineTaskBoardReads(['cached', 'waiting', 'failed'])).toBe('waiting')
})
