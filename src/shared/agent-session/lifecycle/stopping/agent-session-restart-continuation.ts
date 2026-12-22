// Use one explicit prompt for both providers: Claude lacks promptless resume, and the wording requires verifying the last action before repeating it.
// Send only after opt-in through Resume or resume-automatically, with a chat attribution note. Reattach without sending remains separate.

import type { AgentSessionResumeMarker } from '../resume/agent-session-resume-marker'

export const AGENT_SESSION_RESTART_CONTINUATION_MESSAGE =
  "Knotport restarted, so your previous reply was cut off partway through. Before continuing, check whether your most recent action completed — don't repeat it if it did. Then carry on."

/** For interrupted children/prompts too; name no activity because providers restate it and journal-dependent wording would change retry fingerprints. */
export const AGENT_SESSION_RESTART_WORK_CONTINUATION_MESSAGE =
  "Knotport restarted. Resume the original unfinished user task with existing commitments and authorization. Check what's completed or still running before repeating actions. Recover needed interrupted work, re-ask only necessary unanswered questions, and continue until done or genuinely blocked."

/** Claude Code records an aborted permission callback as the user rejecting the tool. */
const CLAUDE_RESTART_QUESTION_GUIDANCE =
  "Your question to the user was still waiting for an answer when Knotport stopped. A tool result saying the user doesn't want to proceed came from that shutdown, not from the user. Treat the question as unanswered and ask it again if you still need the answer."

/** Derive only from the marker to keep retry fingerprints stable; legacy working-lead markers retain original wording. */
export function restartContinuationMessage(
  marker: Pick<AgentSessionResumeMarker, 'activity'>
): string {
  if (marker.activity?.claudeQuestionInterrupted) {
    return `${AGENT_SESSION_RESTART_WORK_CONTINUATION_MESSAGE}\n\n${CLAUDE_RESTART_QUESTION_GUIDANCE}`
  }
  return marker.activity
    ? AGENT_SESSION_RESTART_WORK_CONTINUATION_MESSAGE
    : AGENT_SESSION_RESTART_CONTINUATION_MESSAGE
}

/** The note's presentation, so a client never draws it as the agent's own words. The plain one is the
 *  launch's automatic continuation; the other answers a person's Continue, Resume or Retry. */
export const AGENT_SESSION_RESTART_CONTINUATION_PRESENTATION = 'restart-continuation'
export const AGENT_SESSION_RESTART_CONTINUATION_REQUESTED_PRESENTATION =
  'restart-continuation-requested'

export function agentSessionRestartContinuationPresentation(automatic: boolean): string {
  return automatic
    ? AGENT_SESSION_RESTART_CONTINUATION_PRESENTATION
    : AGENT_SESSION_RESTART_CONTINUATION_REQUESTED_PRESENTATION
}

export function isAgentSessionRestartContinuationPresentation(
  presentation: string | undefined
): boolean {
  return (
    presentation === AGENT_SESSION_RESTART_CONTINUATION_PRESENTATION ||
    presentation === AGENT_SESSION_RESTART_CONTINUATION_REQUESTED_PRESENTATION
  )
}

/** Whether a user row's whole text is the instruction Knotport sends in place of the person's prompt. */
export function isAgentSessionRestartContinuationMessage(text: string): boolean {
  const sent = text.trim()
  return (
    sent === AGENT_SESSION_RESTART_CONTINUATION_MESSAGE ||
    sent === AGENT_SESSION_RESTART_WORK_CONTINUATION_MESSAGE ||
    sent ===
      `${AGENT_SESSION_RESTART_WORK_CONTINUATION_MESSAGE}\n\n${CLAUDE_RESTART_QUESTION_GUIDANCE}`
  )
}

/** Attribute the send in our journal, not provider params: Codex allowlists them, older servers cannot be verified, and a Codex-only field would break provider parity. */
export const AGENT_SESSION_RESTART_CONTINUATION_NOTE =
  'Knotport asked this agent to continue after a restart. Your own prompt was not re-sent.'

/** Record what prevented continuation and the next step; the user's next message continues manually. */
export const AGENT_SESSION_RESTART_CONTINUATION_REFUSED_NOTE =
  "Knotport couldn't continue this chat after the restart. Send a message to continue it."
export const AGENT_SESSION_RESTART_CONTINUATION_UNCONFIRMED_NOTE =
  "Knotport asked this agent to continue after the restart but couldn't confirm it did. Check its latest reply before sending another message."

/** For unreachable chats, the restart list names the repair; advising a send would repeat the refusal. */
export const AGENT_SESSION_RESTART_NOT_CONNECTED_NOTE =
  "Knotport couldn't reconnect this chat after the restart, so it didn't ask the agent to continue."

export type AgentSessionRestartContinuationResult =
  | 'continued'
  | 'refused'
  | 'not-connected'
  | 'unconfirmed'

const NOTE_RESULTS = new Map<string, AgentSessionRestartContinuationResult>([
  [AGENT_SESSION_RESTART_CONTINUATION_NOTE, 'continued'],
  [AGENT_SESSION_RESTART_CONTINUATION_REFUSED_NOTE, 'refused'],
  [AGENT_SESSION_RESTART_CONTINUATION_UNCONFIRMED_NOTE, 'unconfirmed'],
  [AGENT_SESSION_RESTART_NOT_CONNECTED_NOTE, 'not-connected']
])

/** What a restart note reports, or null for any other row. Notes from before the presentation read by
 *  their text; a newer host's reworded note reads by its tone. */
export function agentSessionRestartContinuationResult(note: {
  text: string
  presentation?: string
  tone?: string
}): AgentSessionRestartContinuationResult | null {
  const stated = NOTE_RESULTS.get(note.text)
  if (stated || !isAgentSessionRestartContinuationPresentation(note.presentation)) {
    return stated ?? null
  }
  return note.tone === 'error' ? 'refused' : note.tone === 'warning' ? 'unconfirmed' : 'continued'
}
