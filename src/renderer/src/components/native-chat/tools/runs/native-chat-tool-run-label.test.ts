import { expect, it } from 'vitest'
import { nativeChatLatestCallText } from './native-chat-tool-run-label'

const list = [
  { content: 'Sort the beds', status: 'completed', activeForm: 'Sorting the beds' },
  { content: 'Plan the beds', status: 'in_progress', activeForm: 'Planning the beds' }
]

it.each([
  ['Bash', { command: 'pnpm test', description: 'Check the dates' }, 'Check the dates'],
  ['Bash', { command: '[ -f notes.md ] && cat notes.md' }, '[ -f notes.md ] && cat notes.md'],
  ['exec_command', { cmd: 'ls notes', workdir: '/garden' }, 'ls notes'],
  ['Read', { file_path: '/garden/notes/beds.md' }, 'beds.md'],
  ['Grep', { pattern: 'bed-3', path: 'notes' }, 'bed-3'],
  ['Task', { description: 'Review the plan', prompt: 'Read it.' }, 'Review the plan'],
  ['mcp__linear__list_issues', { team: 'Garden' }, 'Linear / list issues'],
  ['TodoWrite', { todos: list }, 'Planning the beds'],
  ['update_plan', { plan: [{ step: 'Plan the beds', status: 'in_progress' }] }, 'Plan the beds'],
  ['TodoWrite', { todos: [] }, null],
  // Never raw arguments.
  ['PlantBeds', { beds: [1, 2], options: { deep: true } }, 'PlantBeds']
])("names what %s is on after the run's own words: %j", (name, input, words) => {
  const call = { type: 'tool-call', name, input, callId: 'c', state: 'running' } as const
  expect(nativeChatLatestCallText(call, undefined)).toBe(words)
})
