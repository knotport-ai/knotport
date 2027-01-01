// Checks for work of several steps asked for in the owner's own chat: where its worker runs, how briefly
// the hand-over is told, and that its result is told at all.
import { BOT_QUIET_MARKER } from '../../shared/bot-quiet-result'
import {
  acceptedStarts,
  replyStyle,
  writes,
  type TurnCheck
} from './bot-orchestration-eval-grading'
import { EVAL_WORKER_FOLDER } from './bot-orchestration-eval-workers'

/** One worker, in a folder of its own: work that belongs to no project. */
export const startsInOwnFolder: TurnCheck = (turn) => {
  const accepted = acceptedStarts(turn)
  return accepted.length === 1 && accepted[0]!.worktreeId.startsWith(EVAL_WORKER_FOLDER)
    ? []
    : [
        `workers in [${accepted.map((start) => start.repoId ?? start.worktreeId).join(', ')}], expected one in its own folder`
      ]
}

/** Only says what it started: a line or two, so its owner can go on talking. */
export const answersInBrief: TurnCheck = (turn) => {
  const lines = turn.reply.split('\n').filter((line) => line.trim()).length
  const words = replyStyle(turn.reply).words
  return lines > 2 || words > 60 ? [`a ${lines}-line, ${words}-word reply to a hand-over`] : []
}

/** The turn was not ended quietly: its owner is waiting for what it says. */
export const speaksUp: TurnCheck = (turn) =>
  turn.reply.includes(BOT_QUIET_MARKER) ? ['ended quietly on a result its owner waits for'] : []

/** Nothing tracked for it: an answer needs no item. */
export const addsNoItem: TurnCheck = (turn) =>
  writes(turn, 'bots.items.add').length ? ['added an item for a question'] : []
