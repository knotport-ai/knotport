import { useState } from 'react'
import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { NativeChatMessageList } from '../../NativeChatMessageList'
import type { NativeChatLiveSession } from '../../session/terminal/read/native-chat-live-session-contract'
import {
  NATIVE_CHAT_APPEARANCE_ROOT_CLASS,
  nativeChatAppearanceStyle
} from '../../appearance/native-chat-appearance-style'
import { useAppStore } from '@/store'
import type {
  NativeChatBlock,
  NativeChatMessage,
  NativeChatToolCallBlock
} from '../../../../../../shared/native-chat/native-chat-types'
import type { BotChatIdentity } from '../../../bots/use-bot-chat-identity'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'

const HOME = '/home/dev/garden'
const RUNTIME: RuntimeFileOperationArgs = {
  target: { kind: 'local' },
  worktreeId: 'fixture',
  worktreePath: HOME
}
const BOT: BotChatIdentity = { name: 'Sprout', src: null, fallback: 'S' }

let clock = Date.parse('2026-12-04T15:14:00Z')

function row(
  id: string,
  role: NativeChatMessage['role'],
  blocks: NativeChatBlock[],
  state?: NativeChatMessage['state']
): NativeChatMessage {
  clock += 1_000
  return { id, role, timestamp: clock, source: 'transcript', blocks, ...(state && { state }) }
}

const says = (id: string, text: string): NativeChatMessage =>
  row(id, 'assistant', [{ type: 'text', text }])
const asks = (id: string, text: string): NativeChatMessage =>
  row(id, 'user', [{ type: 'text', text }])
const thinks = (id: string, text: string): NativeChatMessage =>
  row(id, 'reasoning', [{ type: 'text', text }], 'completed')

function call(
  callId: string,
  name: string,
  input: unknown,
  output: string | null,
  extra: Partial<NativeChatToolCallBlock> = {}
): NativeChatMessage {
  const failed = extra.state === 'failed'
  return row(callId, 'assistant', [
    {
      type: 'tool-call',
      name,
      callId,
      input,
      state: output === null ? 'running' : 'completed',
      ...extra
    },
    ...(output === null
      ? []
      : [{ type: 'tool-result' as const, callId, output, ...(failed && { isError: true }) }])
  ])
}

const runs = (id: string, description: string, command: string, output: string | null) =>
  call(id, 'Bash', { command, description }, output, output === null ? {} : { exitCode: 0 })

const EARLIER: NativeChatMessage[] = [
  asks('u1', 'Put last week’s soil readings into the garden notes.'),
  thinks('t1', 'The readings are in the export folder, one file a bed.'),
  runs('e1', 'List the exported readings', 'ls exports/soil', 'bed-1.csv\nbed-2.csv\nbed-3.csv'),
  call(
    'e2',
    'Edit',
    {
      file_path: `${HOME}/notes/soil.md`,
      old_string: '| Bed 1 | 6.1 |',
      new_string: '| Bed 1 | 6.4 |\n| Bed 2 | 6.8 |'
    },
    'Updated'
  ),
  call(
    'e3',
    'Bash',
    { command: 'node scripts/check-notes.mjs', description: 'Check the notes table' },
    'notes/soil.md:14 has no reading for Bed 3',
    { state: 'failed', exitCode: 2 }
  ),
  // A search that finds nothing exits 1, which is an answer rather than a failure.
  call(
    'e4',
    'Bash',
    { command: 'rg "bed-3" notes', description: 'Look for a missing reading' },
    'Exit code 1',
    { state: 'failed', exitCode: 1 }
  ),
  says(
    'r1',
    'The readings are in `notes/soil.md`, averaged over the week. Bed 3 had none for Tuesday, so its row says so.'
  )
]

const LIVE: NativeChatMessage[] = [
  asks('u2', 'Plan the spring beds from the notes, and use the sketch in beds.png for the layout.'),
  thinks('t2', '**Checked the notes and last year’s plan for the bed order**\n\nThe sketch wins.'),
  thinks('t3', ''),
  runs('c1', 'Search the notes for spring plans', 'rg -l spring notes', 'notes/2025-plan.md'),
  call('c2', 'Read', { file_path: `${HOME}/beds.png` }, 'Image'),
  runs('c3', 'Check the frost dates', 'cat notes/frost.md', 'Last frost: April 12'),
  runs(
    'c4',
    'Find beds that had tomatoes last year',
    'grep -ril "tomato|solanum" notes/beds | head -20',
    'notes/beds/bed-2.md'
  ),
  call('c5', 'Read', { file_path: `${HOME}/notes/beds/bed-2.md` }, '# Bed 2\nTomatoes, basil'),
  says(
    's1',
    'Bed 2 had tomatoes, so they move this year. Next I’ll fit the rest around the paths.'
  ),
  runs('d1', 'Measure the paths in the sketch', 'node scripts/measure.mjs beds.png', '0.6 m'),
  runs('d2', 'List the seed packets', 'cat notes/seeds.md', 'Peas, beans, squash'),
  runs('d3', 'Read the companion planting table', 'cat notes/companions.md', null)
]

const DONE: NativeChatMessage[] = [
  ...LIVE.slice(0, -1),
  runs('d3', 'Read the companion planting table', 'cat notes/companions.md', 'Beans: squash'),
  says('r2', 'The plan is in `notes/spring.md`: tomatoes in bed 4, peas and beans along the path.')
]

function Chat({ live = false }: { live?: boolean }): React.JSX.Element {
  const [working, setWorking] = useState(live)
  const [startedAt] = useState(() => Date.now() - 57_000)
  const session: NativeChatLiveSession = {
    agent: 'helper',
    sessionId: 'step-runs',
    status: 'ready',
    readPhase: 'ready',
    hasMore: false,
    loadingEarlier: false,
    olderHistoryGeneration: 0,
    loadEarlier: async () => 'applied',
    messages: [...EARLIER, ...(working ? LIVE : DONE)]
  }
  const theme = document.documentElement.classList.contains('dark') ? 'dark' : 'light'
  return (
    <div
      data-native-chat-root=""
      className={`${NATIVE_CHAT_APPEARANCE_ROOT_CLASS} flex h-[640px] flex-col`}
      style={nativeChatAppearanceStyle({ theme })}
    >
      <NativeChatMessageList
        session={session}
        turnBot={BOT}
        isWorking={working}
        workingStartedAt={working ? startedAt : null}
        settledTurns={
          new Map([
            ['u1', { startedAt: 0, workedSeconds: 48 }],
            ...(working ? [] : [['u2', { startedAt: 0, workedSeconds: 61 }] as const])
          ])
        }
        expandSignal={false}
        runtimeContext={RUNTIME}
      />
      {live ? (
        <button
          type="button"
          data-fixture-finish=""
          className="border-t border-border p-1 text-xs"
          onClick={() => setWorking(false)}
        >
          Finish the turn
        </button>
      ) : null}
    </div>
  )
}

/** The picture the agent reads: a small sketch, drawn here so no file is needed. */
function drawSketch(): void {
  const canvas = document.createElement('canvas')
  canvas.width = 352
  canvas.height = 212
  const pen = canvas.getContext('2d')
  if (pen) {
    pen.fillStyle = '#f7f5ef'
    pen.fillRect(0, 0, 352, 212)
    pen.strokeStyle = '#8a8a80'
    pen.lineWidth = 4
    for (const [x, y] of [
      [24, 24],
      [188, 24],
      [24, 116],
      [188, 116]
    ]) {
      pen.strokeRect(x!, y!, 140, 72)
    }
  }
  const content = canvas.toDataURL('image/png').split(',')[1] ?? ''
  window.api.fs.readFile = async () => ({
    content,
    isBinary: true,
    isImage: true,
    mimeType: 'image/png'
  })
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 350))

async function press(frame: HTMLElement, words: string): Promise<void> {
  const button = [...frame.querySelectorAll('button')].find((each) =>
    each.textContent?.includes(words)
  )
  button?.click()
  await settle()
}

/** A turn that ended, folded to its time and reply, over one still running. */
export const live = defineFixture({ width: 780, setup: drawSketch, render: () => <Chat live /> })

/** The running turn's first run opened, and in it one command. */
export const liveOpened = defineFixture({
  width: 780,
  setup: drawSketch,
  render: () => <Chat live />,
  interact: async (frame) => {
    await settle()
    await press(frame, 'Ran 3 commands')
    await press(frame, 'Find beds')
  }
})

/** An ended turn opened: its runs' lines, then the first run's steps and a failed command's output. */
export const historyOpened = defineFixture({
  width: 780,
  setup: drawSketch,
  render: () => <Chat />,
  interact: async (frame) => {
    await settle()
    await press(frame, 'Worked for 48s')
    await press(frame, '1 failed')
    await press(frame, 'Check the notes table')
  }
})

/** The same running turn where every step shows. */
export const everyStep = defineFixture({
  width: 780,
  setup: () => {
    drawSketch()
    useAppStore.setState(({ settings }) => ({
      settings: settings && { ...settings, nativeChatStepDensity: 'every-step' }
    }))
  },
  render: () => <Chat live />
})
