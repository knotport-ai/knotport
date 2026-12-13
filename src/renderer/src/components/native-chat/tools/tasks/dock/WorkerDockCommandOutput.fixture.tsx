// Background commands in the chat's dock: a row opened in place (running with and without output,
// finished, failed, five at once) and the full output beside the chat. The host is stubbed; every
// command, path and line of output is invented.

import { defineFixture } from '../../../../../component-fixtures/component-fixture'
import { nativeChatAppearanceStyle } from '../../../appearance/native-chat-appearance-style'
import { NativeChatStructuredSessionStatus } from '../NativeChatStructuredSessionStatus'
import type { StructuredSessionBackgroundTasksView } from '../../../../../../../shared/agent-session/view/structured-session-background-tasks-view'
import type { AgentChildWorkView } from '../../../../../../../shared/agent-status/child-work/agent-status-child-work-view'
import type { BackgroundCommandOutput } from '../../../../../../../shared/agent-session/background-tasks/background-command-output'
import type { RuntimeClientTarget } from '../../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'

const SESSION = 'fixture-output-session'
const LOCAL: RuntimeClientTarget = { kind: 'local' }
const MINUTE = 60_000

type Command = {
  id: string
  description: string
  command: string
  state: 'running' | 'done' | 'failed'
  startedAgo: number
  ranFor?: number
  lines: string[]
}

const COMMANDS: Record<string, Command> = {
  watch: {
    id: 'watch',
    description: 'Watch preview restarts',
    command: "tail -n0 -F out/preview/events.log | grep --line-buffered -E 'restart|halt|exit'",
    state: 'running',
    startedAgo: 13 * MINUTE,
    lines: []
  },
  tests: {
    id: 'tests',
    description: 'Unit tests in watch mode',
    command: 'pnpm vitest --watch src/parser',
    state: 'running',
    startedAgo: 6 * MINUTE,
    lines: [
      '✓ src/parser/tokenize.test.ts (14 tests) 38ms',
      '✓ src/parser/comments.test.ts (9 tests) 51ms',
      '✓ src/parser/round-trip.test.ts (6 tests) 112ms',
      '',
      ' Test files  3 passed (3)',
      '      Tests  29 passed (29)',
      '   Duration  1.42s',
      '',
      'Watching for file changes…',
      'change src/parser/comments.ts, rerunning 1 file',
      '✓ src/parser/comments.test.ts (9 tests) 47ms'
    ]
  },
  server: {
    id: 'server',
    description: 'Dev server',
    command: 'pnpm dev --port 5173 --host 127.0.0.1',
    state: 'running',
    startedAgo: 27 * MINUTE,
    lines: [
      'vite v6.2.0 dev server running at:',
      '  Local:   http://127.0.0.1:5173/',
      'ready in 612 ms',
      '14:09:12 hmr update /src/app/routes.tsx'
    ]
  },
  build: {
    id: 'build',
    description: 'Build the web bundle',
    command: 'pnpm build:web --mode production',
    state: 'done',
    startedAgo: 4 * MINUTE,
    ranFor: 48_000,
    lines: [
      'vite v6.2.0 building for production…',
      'transforming (812) src/app/routes.tsx',
      '✓ 1,204 modules transformed.',
      'dist/index.html                 0.62 kB │ gzip:   0.38 kB',
      'dist/assets/index-3f9a2c.css   38.14 kB │ gzip:   7.92 kB',
      'dist/assets/index-b71e04.js   412.60 kB │ gzip: 128.07 kB',
      '✓ built in 47.81s'
    ]
  },
  types: {
    id: 'types',
    description: 'Type-check the workspace',
    command: 'pnpm tsc --noEmit -p tsconfig.web.json',
    state: 'failed',
    startedAgo: 3 * MINUTE,
    ranFor: 31_000,
    lines: [
      "src/app/session.ts(42,7): error TS2322: Type 'string | undefined' is not assignable to type 'string'.",
      "src/app/session.ts(57,19): error TS2345: Argument of type 'number' is not assignable to parameter of type 'SessionId'.",
      "src/parser/comments.ts(12,3): error TS6133: 'trailing' is declared but its value is never read.",
      '',
      'Found 3 errors in 2 files.'
    ]
  }
}

function view(command: Command, now: number): AgentChildWorkView {
  const settled = command.state !== 'running'
  return {
    id: `fixture-child-${command.id}`,
    providerId: `fixture-task-${command.id}`,
    kind: 'command',
    description: command.description,
    state: settled ? 'done' : 'working',
    membership: settled ? 'settled' : 'live',
    ...(settled
      ? {
          outcome: command.state === 'failed' ? ('failed' as const) : ('succeeded' as const),
          settledAt: now - command.startedAgo + (command.ranFor ?? 0)
        }
      : {}),
    firstObservedAt: now - command.startedAgo,
    observedAt: now,
    stoppable: !settled,
    invocation: { invocationId: `fixture-run-${command.id}`, generation: 1 }
  }
}

function tasks(ids: string[]): StructuredSessionBackgroundTasksView {
  const now = Date.now()
  return {
    show: true,
    isMonitoring: true,
    tasks: [],
    settledTasks: [],
    children: ids.map((id) => view(COMMANDS[id]!, now)),
    supportsStop: true,
    offersStopAll: false,
    incomplete: false
  }
}

function output(command: Command): BackgroundCommandOutput {
  const file = `/tmp/fixture-agent/tasks/${command.id}.output`
  return {
    found: true,
    command: command.command,
    outputFile: file,
    text: command.lines.join('\n'),
    truncated: false,
    follow: `tail -n 200 -F -- '${file}'`
  }
}

function stubHost(): void {
  const runtime: unknown = window.api.runtime
  Reflect.set(window.api, 'runtime', {
    ...(typeof runtime === 'object' ? runtime : {}),
    call: async ({ method, params }: { method: string; params?: { taskId?: string } }) => {
      const command = Object.values(COMMANDS).find(
        (candidate) => `fixture-task-${candidate.id}` === params?.taskId
      )
      return method === 'agentSession.backgroundCommandOutput' && command
        ? { ok: true, result: output(command), _meta: { runtimeId: 'runtime-fixture' } }
        : { ok: false, error: { code: 'runtime_error', message: method } }
    }
  })
}

const PROSE = [
  'The tokenizer now keeps a comment attached to the token after it, so a pass through the printer leaves comments where they were.',
  'Parser: comments survive a format pass; the round-trip fixture covers trailing comments.',
  'Build: the web bundle builds in production mode. A watcher reports restarts while the preview runs.'
]

function ChatPane({ ids, height }: { ids: string[]; height: number }) {
  return (
    // The chat's tab group body, as in the app: the full output sheet opens inside it.
    <div
      data-tab-group-body-id="fixture-group"
      data-worktree-id="fixture-worktree"
      className="relative overflow-hidden"
      style={{ height }}
    >
      <div
        data-native-chat-root=""
        className="native-chat-appearance flex h-full flex-col bg-chat-canvas"
        style={nativeChatAppearanceStyle({})}
      >
        <div className="flex-1 space-y-2.5 overflow-hidden px-6 pt-5 text-sm text-chat-foreground">
          {PROSE.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
        <div className="relative shrink-0 px-4 pt-2">
          <NativeChatStructuredSessionStatus
            sessionId={SESSION}
            target={LOCAL}
            paneKey="fixture-pane"
            isVisible
            backgroundTasks={tasks(ids)}
            stop={{ stoppingTaskIds: new Set(), stoppingAll: false, onStop: () => {} }}
          />
        </div>
        <div className="mx-4 mt-9 mb-3 flex h-11 shrink-0 items-center rounded-xl border border-border px-3.5 text-sm text-chat-foreground-faint">
          Ask anything, @ or /
        </div>
      </div>
    </div>
  )
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function rowButton(frame: HTMLElement, description: string): HTMLButtonElement | undefined {
  return [
    ...frame.ownerDocument.querySelectorAll<HTMLButtonElement>('[data-worker-dock-open]')
  ].find((button) => button.textContent?.includes(description))
}

/** Opens the dock, then the row (in place, or the old details dialog), then the full output. */
function interact(open: string, sheet: boolean, find?: string) {
  return async (frame: HTMLElement) => {
    frame.querySelector<HTMLButtonElement>('[data-worker-dock-pill]')?.click()
    await pause(250)
    rowButton(frame, COMMANDS[open]!.description)?.click()
    await pause(600)
    if (!sheet) {
      return
    }
    ;[...frame.ownerDocument.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Full output'))
      ?.click()
    await pause(600)
    const input = frame.ownerDocument.querySelector<HTMLInputElement>(
      '[data-worker-dock-output-sheet] input'
    )
    if (find && input) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, find)
      input.dispatchEvent(new Event('input', { bubbles: true }))
      await pause(200)
    }
  }
}

function scene(ids: string[], open: string, options: { sheet?: boolean; find?: string } = {}) {
  const sheet = options.sheet ?? false
  return defineFixture({
    width: sheet ? 840 : 600,
    setup: stubHost,
    render: () => <ChatPane ids={ids} height={560} />,
    interact: interact(open, sheet, options.find)
  })
}

export const runningNoOutput = scene(['watch'], 'watch')
export const runningWithOutput = scene(['tests'], 'tests')
export const finished = scene(['build'], 'build')
export const failed = scene(['types'], 'types')
export const fiveCommands = scene(['tests', 'watch', 'server', 'types', 'build'], 'tests')
export const fullOutputRunning = scene(['tests'], 'tests', { sheet: true })
export const fullOutputFind = scene(['types'], 'types', { sheet: true, find: 'error' })
