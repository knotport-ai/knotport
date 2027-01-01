// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  NativeChatBlock,
  NativeChatToolCallBlock
} from '../../../../../../shared/native-chat/native-chat-types'
import { NativeChatRunToggleContext } from './native-chat-run-toggle-context'
import { NativeChatToolRun } from './NativeChatToolRun'

vi.mock('../../media/images/NativeChatImageAttachments', () => ({
  NativeChatImageAttachments: ({ blocks }: { blocks: readonly unknown[] }) =>
    blocks.length > 0 ? <div data-testid="viewed-image" /> : null
}))

afterEach(cleanup)

function call(
  callId: string,
  input: { command: string; description?: string },
  {
    state = 'completed',
    exitCode,
    output = ''
  }: { state?: NativeChatToolCallBlock['state']; exitCode?: number; output?: string } = {}
): NativeChatBlock[] {
  const block: NativeChatToolCallBlock = {
    type: 'tool-call',
    name: 'Bash',
    input,
    callId,
    state,
    ...(exitCode === undefined ? {} : { exitCode })
  }
  return state === 'running'
    ? [block]
    : [block, { type: 'tool-result', callId, output, isError: state === 'failed' }]
}

const sort = call('sort', { command: 'pnpm test dates', description: 'Check the date order' })
const list = call('list', { command: 'ls notes' })
const running = call(
  'draw',
  { command: 'pnpm draw --bed 3', description: 'Draw the third bed' },
  { state: 'running' }
)
const failed = call(
  'fit',
  { command: 'pnpm fit', description: 'Fit the paths' },
  { state: 'failed', exitCode: 2, output: 'Bed 3 is too wide' }
)
const emptySearch = call(
  'find',
  { command: 'rg "bed-4" notes' },
  { state: 'failed', exitCode: 1, output: 'Exit code 1' }
)

function run(
  blocks: NativeChatBlock[],
  props: Partial<React.ComponentProps<typeof NativeChatToolRun>> = {}
) {
  return <NativeChatToolRun blocks={blocks} expandSignal={false} disclosureId="run" {...props} />
}
const live = { activeTurnIsWorking: true, trailing: true }
const heads = () => [...document.querySelectorAll<HTMLElement>('[data-native-chat-tool-run-state]')]
const steps = () => [
  ...document.querySelectorAll<HTMLElement>('[data-native-chat-tool-run-row] button')
]

describe('a run of steps', () => {
  it('is one line while it runs, naming the call it is on, and keeps that line as it ends', () => {
    const { rerender } = render(run([...sort, ...list, ...running], live))
    const [head] = heads()
    expect(heads()).toHaveLength(1)
    expect(head!.textContent).toBe('Running 3 commandsDraw the third bed')
    expect(steps()).toEqual([])

    rerender(run([...sort, ...list, ...call('draw', { command: 'pnpm draw --bed 3' })]))
    expect(heads()).toEqual([head])
    expect(head!.textContent).toBe('Ran 3 commands')
  })

  it('falls back to the command where the agent did not say what it is for', () => {
    render(run([...sort, ...call('x', { command: 'ls notes' }, { state: 'running' })], live))
    expect(heads()[0]!.textContent).toBe('Running 2 commandsls notes')
  })

  it('counts a lone call too, so its words do not change shape as calls join', () => {
    render(run(sort))
    expect(heads()[0]!.textContent).toBe('Ran 1 command')
  })

  it('counts what failed in rose once it settles, and an empty search as no failure', () => {
    const blocks = [...sort, ...emptySearch, ...failed]
    const { rerender } = render(run(blocks, live))
    expect(heads()[0]!.textContent).not.toContain('failed')
    rerender(run(blocks))
    const count = screen.getByText('· 1 failed')
    expect(count.parentElement!.className).toContain('text-chat-process-failed')
    rerender(run([...sort, ...emptySearch]))
    expect(heads()[0]!.textContent).not.toContain('failed')
  })

  it('opens to its steps and tells the reader opened it', () => {
    const onToggled = vi.fn()
    render(<NativeChatRunToggleContext value={onToggled}>{run(sort)}</NativeChatRunToggleContext>)
    fireEvent.click(heads()[0]!)
    expect(steps()).toHaveLength(1)
    fireEvent.click(heads()[0]!)
    expect(onToggled.mock.calls).toEqual([
      ['run', true],
      ['run', false]
    ])
  })

  it('starts open where every step shows', () => {
    render(run([...sort, ...list], { expandSignal: true }))
    expect(steps().map((step) => step.getAttribute('aria-expanded'))).toEqual(['false', 'false'])
  })
})

describe('a step of an opened run', () => {
  const open = (blocks: NativeChatBlock[]) => {
    render(run(blocks, { expandSignal: true }))
    return steps()
  }

  it("shows the agent's words for a command, and the command and output only once opened", () => {
    const [step] = open(
      call(
        'sort',
        { command: 'pnpm test dates', description: 'Check the date order' },
        { output: '4 passed' }
      )
    )
    // Which tool ran is said to a screen reader alone.
    expect(step!.querySelector('.sr-only')!.textContent!.trim()).toBe('Bash Ran')
    expect(step!.querySelector('.truncate')!.textContent).toBe('Check the date order')
    expect(document.querySelector('[data-native-chat-step-detail]')).toBeNull()
    fireEvent.click(step!)
    const detail = document.querySelector('[data-native-chat-step-detail]')!
    expect(detail.textContent).toBe('$ pnpm test dates4 passed')
    expect(detail.className).toContain('bg-chat-process-surface')
    expect(detail.className).not.toMatch(/\bborder/)
  })

  it('leaves its right edge clean unless it failed, and then shows the exit code', () => {
    const [fine, broken, found] = open([...sort, ...failed, ...emptySearch])
    expect(fine!.textContent).not.toMatch(/exit|\ds\b/)
    expect(found!.textContent).not.toMatch(/exit/)
    expect(broken!.textContent).toContain('exit 2')
    expect(broken!.querySelector('svg')!.parentElement!.className).toContain(
      'text-chat-process-failed'
    )
    fireEvent.click(broken!)
    const detail = document.querySelector('[data-native-chat-step-detail="failed"]')!
    expect(detail.className).toContain('bg-chat-process-failed-surface')
  })

  it('holds the image it viewed, which no closed run shows', () => {
    const image: NativeChatBlock[] = [
      {
        type: 'tool-call',
        name: 'Read',
        input: { file_path: '/garden/plots/beds.png' },
        callId: 'view',
        state: 'completed'
      },
      { type: 'tool-result', callId: 'view', output: '' }
    ]
    render(run([...sort, ...image]))
    expect(screen.queryByTestId('viewed-image')).toBeNull()
    fireEvent.click(heads()[0]!)
    const row = screen.getByTestId('viewed-image').closest('[data-native-chat-tool-run-row]')!
    expect(row.textContent).toContain('beds.png')
  })
})

describe('a run of thoughts alone', () => {
  const asides = (thinking: boolean) => ({
    before: new Map(),
    after: [<p key="thought:1">Sort the rows first.</p>],
    thinking,
    thoughtIds: ['1']
  })

  it('is one Thinking line that settles to Thought', () => {
    const { rerender } = render(run([], { ...live, asides: asides(true) }))
    expect(heads().map((head) => head.textContent)).toEqual(['Thinking'])
    expect(screen.queryByText('Sort the rows first.')).toBeNull()
    rerender(run([], { asides: asides(false) }))
    expect(heads().map((head) => head.textContent)).toEqual(['Thought'])
    fireEvent.click(heads()[0]!)
    expect(screen.getByText('Sort the rows first.')).toBeTruthy()
  })
})
