import { type ScheduleTask, Touch } from '../../../../shared/orchestration/scheduler'

export function overlaps(a: Touch, b: Touch): boolean {
  return (
    a.root === b.root &&
    (a.path === b.path ||
      (a.kind === 'dir' && (a.path === '.' || b.path.startsWith(`${a.path}/`))) ||
      (b.kind === 'dir' && (b.path === '.' || a.path.startsWith(`${b.path}/`))))
  )
}

export class Cycle extends Error {
  constructor(readonly witness: string[]) {
    super(`Dependency cycle ${witness.join(' → ')}`)
  }
}

/** Validate before installing any state. Keep only the closed walk, excluding a DFS prefix. */
export function compile(tasks: ScheduleTask[]) {
  const ids = new Map(tasks.map((t, i) => [t.key, i]))
  if (ids.size !== tasks.length) {
    throw new Error('Duplicate task key')
  }
  const next = tasks.map((): number[] => [])
  const deps = tasks.map((task, i) =>
    task.after.map((key) => {
      const j = ids.get(key)
      if (j === undefined) {
        throw new Error(`Missing dependency ${key}`)
      }
      next[j].push(i)
      return j
    })
  )
  const color = new Uint8Array(tasks.length)
  for (let i = 0; i < tasks.length; i++) {
    if (color[i]) {
      continue
    }
    const stack = [i],
      cursor = [0]
    color[i] = 1
    while (stack.length) {
      const top = stack.length - 1,
        head = stack[top]
      const edge = deps[head][cursor[top]++]
      if (edge === undefined) {
        color[head] = 2
        stack.pop()
        cursor.pop()
      } else if (color[edge] === 1) {
        throw new Cycle([...stack.slice(stack.indexOf(edge)), edge].map((j) => tasks[j].key))
      } else if (!color[edge]) {
        color[edge] = 1
        stack.push(edge)
        cursor.push(0)
      }
    }
  }
  const conflicts = tasks.map(() => new Set<number>())
  const roots = new Map<string, { scope: Touch; index: number }[]>()
  for (const [i, task] of tasks.entries()) {
    for (const input of task.touches) {
      const scope = Touch.parse(input)
      const writers = roots.get(scope.root) ?? []
      for (const writer of writers) {
        if (writer.index !== i && overlaps(scope, writer.scope)) {
          conflicts[i].add(writer.index)
          conflicts[writer.index].add(i)
        }
      }
      writers.push({ scope, index: i })
      roots.set(scope.root, writers)
    }
  }
  return {
    ids,
    next,
    deps,
    conflicts: conflicts.map((s) => [...s]),
    peers: conflicts.map((s) => Array.from(s, (j) => tasks[j].key))
  }
}
