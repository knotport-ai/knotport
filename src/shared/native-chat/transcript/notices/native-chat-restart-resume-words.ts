import type { AgentSessionKnotportStopCause } from '../../../agent-session/lifecycle/stopping/agent-session-knotport-stop'
import type {
  NativeChatRestartResumeEvent,
  NativeChatRestartResumeState
} from '../folding/native-chat-restart-resume-fold'

/** English pieces; desktop and phone each translate them with the same fallback. */
export const NATIVE_CHAT_RESTART_RESUME_COPY = {
  updated: 'Knotport updated on {{machine}}',
  updatedUnnamed: 'Knotport updated',
  updateRestart: 'Knotport restarted for an update on {{machine}}',
  updateRestartUnnamed: 'Knotport restarted for an update',
  quit: 'Knotport was closed on {{machine}}',
  quitUnnamed: 'Knotport was closed',
  // A remote graceful stop is a server stop or a shared desktop's quit; "stopped" is true of both.
  stopped: 'Knotport stopped on {{machine}}',
  stoppedUnnamed: 'Knotport stopped',
  crash: 'Knotport stopped unexpectedly on {{machine}}',
  crashUnnamed: 'Knotport stopped unexpectedly',
  reboot: '{{machine}} restarted',
  rebootUnnamed: 'The computer running Knotport restarted',
  restarted: 'Knotport restarted on {{machine}}',
  restartedUnnamed: 'Knotport restarted',
  resuming: 'Resuming reply…',
  resumedAutomatically: 'Resumed this reply automatically',
  resumed: 'Resumed this reply',
  paused: 'Reply paused',
  failedUpdate: "Couldn't resume after Knotport updated",
  failedQuit: "Couldn't resume after Knotport was closed",
  failedCrash: "Couldn't resume after Knotport stopped unexpectedly",
  failedReboot: "Couldn't resume after the computer restarted",
  failedRestart: "Couldn't resume after Knotport restarted",
  unconfirmed: "Couldn't confirm that this reply resumed"
} as const

export type NativeChatRestartResumeCopyId = keyof typeof NATIVE_CHAT_RESTART_RESUME_COPY
export type NativeChatRestartResumeSay = (
  id: NativeChatRestartResumeCopyId,
  machine?: string
) => string

const FAILED: Record<AgentSessionKnotportStopCause, NativeChatRestartResumeCopyId> = {
  update: 'failedUpdate',
  quit: 'failedQuit',
  crash: 'failedCrash',
  reboot: 'failedReboot'
}

type NamedId = 'updated' | 'updateRestart' | 'quit' | 'stopped' | 'crash' | 'reboot' | 'restarted'

function whatHappened(
  cause: AgentSessionKnotportStopCause | null,
  state: NativeChatRestartResumeState,
  remoteHost: boolean
): NamedId {
  switch (cause) {
    case 'update':
      return state === 'resumed' ? 'updated' : 'updateRestart'
    case 'quit':
      return remoteHost ? 'stopped' : 'quit'
    case null:
      return 'restarted'
    case 'crash':
    case 'reboot':
      return cause
  }
}

/** The event's one line: what stopped the reply, then what came of it. A failure is one phrase. */
export function nativeChatRestartResumeWords(
  event: Pick<NativeChatRestartResumeEvent, 'cause' | 'automatic'>,
  state: NativeChatRestartResumeState,
  /** Null when the computer has no name to show. */
  host: { machine: string | null; remoteHost: boolean },
  say: NativeChatRestartResumeSay
): { title: string; outcome: string | null } {
  if (state === 'unconfirmed') {
    return { title: say('unconfirmed'), outcome: null }
  }
  if (state === 'failed') {
    return { title: say(event.cause ? FAILED[event.cause] : 'failedRestart'), outcome: null }
  }
  const id = whatHappened(event.cause, state, host.remoteHost)
  // Work in progress reads shorter without the computer; the settled line names it.
  const named = state !== 'resuming' && host.machine !== null
  return {
    title: named ? say(id, host.machine!) : say(`${id}Unnamed`),
    outcome: say(state === 'resumed' && event.automatic ? 'resumedAutomatically' : state)
  }
}
