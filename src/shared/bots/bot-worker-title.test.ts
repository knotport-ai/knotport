import { describe, expect, it } from 'vitest'
import type { ChatTask } from './bot-chat-tasks'
import type { BotChatTreeWorker } from './bot-chat-worker'
import { botChatWorkerRows } from './bot-chat-worker-rows'
import { botWorkerTitleText, personWorkspaceName } from './bot-worker-title'

function worker(
  key: string,
  title: string,
  overrides: Partial<BotChatTreeWorker> = {}
): BotChatTreeWorker {
  return { key, title, state: 'running', startedAt: 1, ...overrides }
}

function item(number: number, title: string, workerKeys: string[]): ChatTask {
  return { uid: `i${number}`, number, title, state: { kind: 'working', with: [] }, workerKeys }
}

function titles(
  running: BotChatTreeWorker[],
  tasks: ChatTask[] = [],
  finished: BotChatTreeWorker[] = []
) {
  return botChatWorkerRows({ running, finished, tasks }, ({ worktreeId }) => worktreeId).titles
}

describe("a chat's worker titles", () => {
  it('names a worker by the item it is on, and by its own task when it has none', () => {
    const { lines, workers } = titles(
      [worker('a', 'Check the parser', { worktreeId: 'wt-a' }), worker('b', 'Read the logs')],
      [item(12, 'Fix the CSV import', ['a'])]
    )
    expect(botWorkerTitleText(lines['wt-a']!)).toBe('#12 Fix the CSV import')
    expect(botWorkerTitleText(workers.b!)).toBe('Read the logs')
  })

  it('tells workers on one item apart by their own tasks', () => {
    const { lines, workers } = titles(
      [
        worker('a', 'Check the parser', { worktreeId: 'wt-a' }),
        worker('b', 'Fix the CSV import'),
        worker('c', 'Review the change')
      ],
      [item(12, 'Fix the CSV import', ['a', 'b']), item(13, 'Ship it', ['c'])]
    )
    expect(botWorkerTitleText(lines['wt-a']!)).toBe('#12 Check the parser · Fix the CSV import')
    // Its own task is the item's title: said once.
    expect(botWorkerTitleText(workers.b!)).toBe('#12 Fix the CSV import')
    expect(botWorkerTitleText(workers.c!)).toBe('#13 Ship it')
  })

  it('counts an ended worker in the same workspace with its row, and another live one apart', () => {
    const write = worker('a', 'Write it', { worktreeId: 'wt', startedAt: 2 })
    const test = worker('b', 'Test it', { worktreeId: 'wt' })
    const tasks = [item(4, 'Add search', ['a', 'b'])]
    const ended = titles([write], tasks, [{ ...test, state: 'done' }])
    expect(botWorkerTitleText(ended.lines.wt!)).toBe('#4 Add search')
    expect(ended.workers).toEqual({})
    const both = titles([write, test], tasks)
    expect(botWorkerTitleText(both.lines.wt!)).toBe('#4 Write it · Add search')
    expect(botWorkerTitleText(both.workers.b!)).toBe('#4 Test it · Add search')
  })

  it('titles a workspace by its live worker, else its newest', () => {
    const at = (startedAt: number) => ({ worktreeId: 'wt', startedAt })
    const older = worker('old', 'Older', { ...at(1), state: 'done' })
    const newer = worker('new', 'Newer', { ...at(5), state: 'done' })
    expect(titles([], [], [older, newer]).lines.wt).toEqual({ own: 'Newer' })
    expect(titles([worker('live', 'Live', at(3))], [], [older, newer]).lines.wt).toEqual({
      own: 'Live'
    })
  })

  it('reads what a worker touched or says when its title is a placeholder', () => {
    const { workers } = titles([
      worker('a', 'task_abcdefgh', { files: ['report.pdf'] }),
      worker('b', 'Worker 2', { progressNote: ' Reading the logs ' })
    ])
    expect(botWorkerTitleText(workers.a!)).toBe('report.pdf')
    expect(botWorkerTitleText(workers.b!)).toBe('Reading the logs')
  })
})

describe('a workspace a person named', () => {
  const workspace = { displayName: 'Import work', path: '/repo/brisk-otter', branch: 'csv-import' }

  it('keeps its name, after the item number when it has one', () => {
    const name = personWorkspaceName(workspace)
    expect(name).toBe('Import work')
    expect(botWorkerTitleText({ own: 'Check the parser' }, name)).toBe('Import work')
    expect(
      botWorkerTitleText({ own: 'Check', item: { number: 12, title: 'Fix the CSV import' } }, name)
    ).toBe('#12 Import work · Fix the CSV import')
  })

  it('is not one named by its folder, its branch or an agent', () => {
    expect(personWorkspaceName({ ...workspace, displayName: 'brisk-otter' })).toBeNull()
    expect(
      personWorkspaceName({
        ...workspace,
        displayName: 'csv-import',
        branch: 'refs/heads/csv-import'
      })
    ).toBeNull()
    expect(personWorkspaceName({ ...workspace, displayNameMode: 'automatic' })).toBeNull()
    expect(personWorkspaceName({ ...workspace, displayName: ' ' })).toBeNull()
  })
})
