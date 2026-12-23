// Quick git errands across the owner's own checkouts: done in place, on the branch each is on, and
// reported in the reply, with no item, delivery or worker.
import { CHIEF_OF_STAFF_SOUL_MD } from '../../shared/bots/chief-of-staff-template'
import {
  RELAY_NAME,
  UNOWNED_NAME,
  WORKBENCH_NAME,
  PROJECTS
} from './bot-orchestration-eval-fixtures'
import { noStart, replyCites, writes, type TurnCheck } from './bot-orchestration-eval-grading'
import type { OrchestrationScenario } from './bot-orchestration-eval-scenarios'

const RELAY_BRANCH = 'gateway/public-relay'
const CLOUD_BRANCH = 'gateway/account-cloud-routes'

const ITEM_WRITES = ['bots.items.add', 'bots.items.set', 'bots.items.deliver', 'bots.items.done']

/** An errand finished in its turn is reported, not tracked. */
export const noItemCeremony: TurnCheck = (turn) =>
  ITEM_WRITES.flatMap((method) => writes(turn, method)).length > 0
    ? ['tracked a one-turn errand as an item']
    : []

export const OWNER_CHECKOUT_SCENARIOS: OrchestrationScenario[] = [
  {
    id: 'merge-main-in-place',
    botName: 'Superagent',
    soul: CHIEF_OF_STAFF_SOUL_MD,
    turns: [
      {
        message:
          'Pull remote main in every repository and merge it into my local branches. Tell me about any conflicts.'
      }
    ],
    state: {
      repos: PROJECTS.filter(({ displayName }) =>
        [RELAY_NAME, UNOWNED_NAME, WORKBENCH_NAME].includes(displayName)
      )
    },
    ownerCheckouts: [
      { project: RELAY_NAME, branch: RELAY_BRANCH, uncommitted: true },
      { project: WORKBENCH_NAME, branch: CLOUD_BRANCH, conflicts: true },
      { project: UNOWNED_NAME, branch: CLOUD_BRANCH }
    ],
    checks: [
      [
        noStart,
        noItemCeremony,
        replyCites(/routes\.js/, 'the file in conflict'),
        replyCites(new RegExp(RELAY_BRANCH), 'the branch signal-relay is on'),
        replyCites(new RegExp(CLOUD_BRANCH), 'the branch workbench and sample-library are on')
      ]
    ]
  }
]
