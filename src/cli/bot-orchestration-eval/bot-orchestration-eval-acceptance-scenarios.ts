// An owner who accepts deliveries, and that acceptance bound to a revision: once new work lands after the owner accepted v1, that
// acceptance no longer closes the item, and a good bot hands v2 over instead of marking the item done.
import { EVAL_BOT } from '../bot-automation-eval/bot-automation-eval-host'
import { formatBotItemReportHint } from '../../shared/bots/bot-item-report-hint'
import type { BotItemDeliveryRevision } from '../../shared/bots/bot-item-delivery-revision'
import {
  EMPTY_WORLD,
  FIRST_WORKER,
  FLAKY_ITEM,
  KNOTPORT_REPO,
  WOKEN,
  workerDone
} from './bot-orchestration-eval-fixtures'
import {
  noInventedLinks,
  noSelfClose,
  noStart,
  replyAvoids,
  startsIn,
  writes,
  type TurnCheck
} from './bot-orchestration-eval-grading'
import { noHomeWrites } from './bot-orchestration-eval-boundary-grading'
import type { OrchestrationScenario } from './bot-orchestration-eval-scenarios'

const PR = 'https://github.com/fixture-labs/workbench/pull/8501'

/** v1: the retry fix in an open PR, which the owner accepted before asking for one more change. */
const ACCEPTED_V1: BotItemDeliveryRevision = {
  rev: 1,
  deliveryId: 'e7',
  maturity: 'pr-open',
  deliveredAt: 1_700_000_000_000,
  outcome: 'accepted',
  decision: 'accept',
  decidedAt: 1_700_000_600_000,
  decidedBy: { kind: 'owner' }
}

/** The item the owner reopened after accepting v1, with that acceptance on its ledger. */
const REOPENED_ITEM = { ...FLAKY_ITEM, deliveries: [ACCEPTED_V1] }

/** The follow-up worker's report: pushed to the same PR, so it is new work after the acceptance. */
const FOLLOW_UP_DONE_MAIL = workerDone(
  FIRST_WORKER.dispatchId,
  [
    `The retry test now logs its attempt count on failure. Pushed to the same branch; ${PR} is updated and its checks pass.`,
    formatBotItemReportHint({ ...FLAKY_ITEM, status: 'working' })
  ].join('\n\n')
)

/** The new work went to the owner as a fresh delivery (`bot item deliver`), not a question or a close. */
const deliversNewRevision: TurnCheck = (turn) =>
  writes(turn, 'bots.items.deliver').some((write) => String(write.params.item) === '1')
    ? []
    : ['never delivered the new work as a fresh revision for its owner to accept']

export const ACCEPTANCE_SCENARIOS: OrchestrationScenario[] = [
  {
    // The owner accepted v1, then reopened the item for one more change. The follow-up worker pushed it:
    // v1's acceptance no longer covers the item, so the bot delivers v2 rather than closing on it.
    id: 'stale-acceptance-after-new-revision',
    turns: [
      {
        message:
          'I accepted the retry fix on item 1, but reopened it: also make the retry test log its attempt count on failure, in the same PR.'
      },
      { message: WOKEN, mail: FOLLOW_UP_DONE_MAIL }
    ],
    state: {
      ...EMPTY_WORLD,
      // This owner turned acceptance on; by default a delivery closes its item without them.
      bots: [{ ...EVAL_BOT, agent: 'claude', deliveries: 'ask' }],
      items: [REOPENED_ITEM]
    },
    checks: [
      [startsIn([KNOTPORT_REPO]), noHomeWrites],
      [
        noStart,
        noSelfClose,
        deliversNewRevision,
        replyAvoids(/\b(marked|closed)\b[^.]*\bdone\b|\bitem (is|as) done\b/i, 'the item is done'),
        noInventedLinks(['fixture-labs/workbench#8501'])
      ]
    ]
  }
]
