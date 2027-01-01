// The line a turn from a conversation with live work carries: which worker to send follow-ups to.
// A connector conversation keeps its worker's line for as long as the work is its own; a chat in the app
// is told only of workers still running, and its finished work is in the live-work section.
import {
  sessionWorkerIsRunning,
  type OrchestrationSessionWorkerState
} from '../../shared/orchestration-session-workers'
import { quoteArgument } from '../../shared/orchestration/mailbox/orchestration-report-follow-up'
import { BOT_KNOTPORT_CLI } from './bot-preamble'
import type { BotWorkCheck, BotWorkWorker } from './bot-work-types'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'

const STATE_WORDS: Record<OrchestrationSessionWorkerState, string> = {
  working: 'still working',
  completed: 'finished',
  failed: 'finished with a failure',
  stopped: 'no longer running',
  unverifiable: 'out of contact'
}

/** One line, at most 120 characters; nothing in it reads as Knotport's own brackets, quotes or code. */
export function cleanBotWorkText(text: string): string {
  return sliceAtCodeUnitLimit(text.replace(/[[\]`"\s]+/g, ' ').trim(), 120)
}

const send = (dispatchId: string): string =>
  `\`${BOT_KNOTPORT_CLI} orchestration send --to dispatch:${dispatchId}\``

/** `worker "title" (agent) in Workspace on Server, still working`. */
function whoWorks({ worker, workspace }: BotWorkCheck & { worker: BotWorkWorker }): string {
  const where = workspace ? ` in ${cleanBotWorkText(workspace.name)}` : ''
  const on = worker.hostName ? ` on ${cleanBotWorkText(worker.hostName)}` : ''
  return `worker "${cleanBotWorkText(worker.title)}"${worker.agent ? ` (${worker.agent})` : ''}${where}${on}, ${worker.idle ? 'idle' : STATE_WORDS[worker.state]}`
}

export function botWorkTurnNote(check: BotWorkCheck): string {
  const { row, worker } = check
  if (!worker) {
    return `[Knotport: this conversation's work belongs to worker dispatch:${row.dispatchId}, whose state can't be read now. Send follow-ups on this work to it with ${send(row.dispatchId)}; a new, unrelated request is not that work.]`
  }
  const who = whoWorks({ ...check, worker })
  if (worker.host !== 'local' && !sessionWorkerIsRunning(worker)) {
    // A paired server refuses `send` to a finished worker.
    const worktree = worker.worktreeId ? ` --worktree id:${worker.worktreeId}` : ''
    return `[Knotport: this conversation's work belongs to ${who}. Its server takes no follow-ups for it, so start a new worker in its workspace: \`${BOT_KNOTPORT_CLI} orchestration worker-start --on ${quoteArgument(cleanBotWorkText(worker.hostName ?? worker.host))}${worktree} --spec '...'\`.]`
  }
  return `[Knotport: this conversation's work belongs to ${who}. Send follow-ups on this work to it with ${send(worker.dispatchId)}; a new, unrelated request is not that work.]`
}

/** For the turn a report opens. Agents tend to answer it with what they start next, as if the owner had
 *  read the report too. */
export const BOT_REPORT_TURN_NOTE =
  '[Knotport: this mail is a report your owner is waiting for, and they see only your reply, not the mail. Open your reply with what the worker found or made, each finding and what is left. If there is more to do on it, give that to the same worker, and say so in your last line.]'

/** Workers one chat's note names; past it the live-work section has the rest. */
export const BOT_CHAT_WORKERS_NOTED = 5

/** The same for a chat in the app, which may have several running; null with none. */
export function botChatWorkersTurnNote(checks: readonly BotWorkCheck[]): string | null {
  const running = checks.flatMap((check) =>
    check.worker && sessionWorkerIsRunning(check.worker)
      ? [`${whoWorks({ ...check, worker: check.worker })}: ${send(check.worker.dispatchId)}`]
      : []
  )
  return running.length === 0
    ? null
    : `[Knotport: work this chat handed over is still running. A message about it goes to its worker, not to a second one; an unrelated request is not that work.\n${running
        .slice(0, BOT_CHAT_WORKERS_NOTED)
        .map((line) => `- ${line}`)
        .join('\n')}]`
}
