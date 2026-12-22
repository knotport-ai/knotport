import { defineFixture } from '../../../../component-fixtures/component-fixture'
import {
  AGENT_SESSION_RESTART_CONTINUATION_NOTE,
  AGENT_SESSION_RESTART_NOT_CONNECTED_NOTE
} from '../../../../../../shared/agent-session/lifecycle/stopping/agent-session-restart-continuation'
import type { NativeChatRestartResumeEvent } from '../../../../../../shared/native-chat/transcript/folding/native-chat-restart-resume-fold'
import { nativeChatRestartResumeEventOf } from '../../../../../../shared/native-chat/transcript/folding/native-chat-restart-resume-fold'
import { NativeChatMarkdown } from '../../markdown/NativeChatMarkdown'
import { NativeChatRestartResumeRow } from './NativeChatRestartResumeRow'
import {
  NativeChatKnotportStopContext,
  type NativeChatKnotportStopView
} from './native-chat-knotport-stop-context'

const AT = new Date(2026, 11, 20, 14, 22).getTime()
const TURN = 'codex:turn-1'
const noop = (): void => {}
const LIVE = { resuming: false, working: false, askedTurnItemId: null, failedTurnItemId: null }
const VIEW: NativeChatKnotportStopView = {
  hostLabel: 'Local Mac',
  remoteHost: false,
  continueAvailable: true,
  offeredTurnItemId: null,
  continueNow: noop,
  usageLimitTurnItemId: null,
  continueUsageLimit: noop
}

const viewWith = (view: Partial<NativeChatKnotportStopView>) => ({ ...VIEW, ...view })

function WithView({
  view,
  children
}: {
  view: NativeChatKnotportStopView
  children: React.ReactNode
}) {
  return (
    <NativeChatKnotportStopContext.Provider value={view}>
      {children}
    </NativeChatKnotportStopContext.Provider>
  )
}

const STOPPED: NativeChatRestartResumeEvent = {
  cause: 'update',
  turnItemId: TURN,
  result: null,
  automatic: false,
  instructed: false,
  answered: false,
  latest: true,
  at: AT
}
function noted(text: string): NativeChatRestartResumeEvent {
  const note = nativeChatRestartResumeEventOf({ type: 'text', text }, AT)
  return { ...note!, cause: 'update', turnItemId: TURN, latest: true }
}

function reply(words: string, event: React.JSX.Element): React.JSX.Element {
  return (
    <div className="flex flex-col gap-4">
      <NativeChatMarkdown content={words} className="text-sm text-chat-foreground" />
      {event}
    </div>
  )
}

function row(
  id: string,
  event: NativeChatRestartResumeEvent,
  view: Partial<NativeChatKnotportStopView> = {}
): React.JSX.Element {
  return (
    <WithView view={viewWith(view)}>
      <NativeChatRestartResumeRow event={event} messageId={id} />
    </WithView>
  )
}

const states = (
  <div className="flex flex-col gap-7 bg-chat-canvas p-6">
    {reply(
      'I matched the merged pull requests against `CHANGELOG.md`. Starting the build check now—',
      row('resuming', STOPPED, { restart: { ...LIVE, resuming: true } })
    )}
    {reply(
      'Nine of the eleven pull requests are listed—',
      row('resumed', noted(AGENT_SESSION_RESTART_CONTINUATION_NOTE))
    )}
    {reply(
      'The desktop manifests match, and I am reading the signing log—',
      row('resumed-open', noted(AGENT_SESSION_RESTART_CONTINUATION_NOTE))
    )}
    {reply(
      'Two entries are missing from the release notes—',
      row('paused', STOPPED, { offeredTurnItemId: TURN })
    )}
    {reply(
      'Drafting the final notes—',
      row('failed', noted(AGENT_SESSION_RESTART_NOT_CONNECTED_NOTE), { retryRestart: noop })
    )}
    {reply(
      'Checking the last two builds—',
      row('failed-open', noted(AGENT_SESSION_RESTART_NOT_CONNECTED_NOTE), { retryRestart: noop })
    )}
  </div>
)

async function openDetails(frame: HTMLElement): Promise<void> {
  const toggles = frame.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')
  // The second of each settled pair, so both the closed and the open row show.
  toggles[1]?.click()
  toggles[3]?.click()
  await new Promise((resolve) => setTimeout(resolve, 300))
}

export const wide = defineFixture({ width: 780, render: () => states, interact: openDetails })
export const narrow = defineFixture({ width: 360, render: () => states, interact: openDetails })
