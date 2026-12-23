// Needs you questions Knotport asks on a bot's item itself, when the work stopped on something only the owner
// can settle: an automatic limit on a watched PR, or an agent that is signed out.
import type { BotItemAsk } from '../../shared/bots/bot-item-ask'
import { tuiAgentDisplayName } from '../../shared/agent-launch/catalog/tui-agent-display-names'
import {
  PR_WATCH_MAX_CI_CONFLICT_CYCLES,
  PR_WATCH_MAX_COMMENT_ONLY_WAKES,
  type BotPrWatchRecord
} from './bot-pr-watch-triggers'

export function prWatchCapAsk({
  prSubject,
  pausedReason
}: Pick<BotPrWatchRecord, 'prSubject' | 'pausedReason'>): BotItemAsk {
  return {
    context:
      pausedReason === 'comment_cap'
        ? `Automatic work on ${prSubject} paused after ${PR_WATCH_MAX_COMMENT_ONLY_WAKES} rounds of comments with no new push.`
        : `Automatic fixes on ${prSubject} paused: checks or merge conflicts still fail after ${PR_WATCH_MAX_CI_CONFLICT_CYCLES} attempts.`,
    intent: 'decision',
    questions: [
      {
        prompt: 'How would you like to proceed?',
        options: [{ label: 'Try a different approach' }, { label: 'Stop and cancel this item' }]
      }
    ]
  }
}

export function signInAsk(agent: string): BotItemAsk {
  const name = tuiAgentDisplayName(agent) ?? agent
  return {
    context: `The work stopped because ${name} is signed out on the computer running it.`,
    intent: 'verify',
    questions: [
      {
        prompt: `Can you sign in to ${name} so the work can continue?`,
        options: [{ label: 'Signed in, continue' }]
      }
    ]
  }
}
