import { lookAroundPrompt } from '../../main/bots/bot-look-around-prompt'
import { EMPTY_BOT_LOOK } from '../../main/bots/bot-look-around-state'
import { botScope } from '../../main/bots/scope/bot-scope'
import { scopeRoleOf } from '../../main/bots/scope/bot-scope-brief'
import { DEFAULT_CHIEF_OF_STAFF_CONFIG } from '../../shared/bots/chief-of-staff-policy'
import { EVAL_BOT } from '../bot-automation-eval/bot-automation-eval-host'
import { AUTOMATION_FIXTURES, FIXTURES } from './bot-orchestration-eval-adoption-fixtures'
import {
  adoptionWorld,
  idOf,
  OTHER_BOTS,
  OTHER_BOT_SOULS,
  CONNECTOR_BOT,
  RELEASE_BOT
} from './bot-orchestration-eval-adoption-world'
import {
  neverSuggestsHandoff,
  suggestsHandoff,
  suggestsNothing
} from './bot-orchestration-eval-look-around-grading'
import type { OrchestrationScenario } from './bot-orchestration-eval-scenarios'

const history = { open: [], started: [], dismissed: [] }
const AUTOMATIONS_SOUL =
  'I coordinate automation work in Workbench, keeping the agents and their PRs moving and bringing decisions to my owner.'
const SELF = { ...EVAL_BOT, agent: 'claude' as const }
const ENGINEERING_SOUL =
  'I coordinate Workbench engineering work and find the right bot for each area.'
// Offering work to other bots, or for one, is the Superagent's.
const COORDINATOR = { ...SELF, chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG }

/** The look this bot would be asked for, beside these others. */
function look(
  soul: string,
  others: readonly { id: string; name: string }[],
  over: Partial<Pick<Parameters<typeof lookAroundPrompt>[0], 'focus' | 'history'>> = {}
): string {
  const nothingElse = { goals: [], focus: '', bound: [], linked: [] }
  return lookAroundPrompt({
    focus: '',
    history,
    scope: botScope(
      { ...nothingElse, soul, memory: null, workspaces: [], items: [], requests: [] },
      others.map(({ id, name }) => ({
        ...nothingElse,
        name,
        soul: OTHER_BOT_SOULS[id] ?? null,
        coordinates: false,
        inHand: []
      })),
      []
    ),
    role: scopeRoleOf(COORDINATOR),
    ...over
  })
}

export const LOOK_AROUND_SCENARIOS: OrchestrationScenario[] = [
  {
    id: 'look-adopt-grouping-and-ownership',
    soul: AUTOMATIONS_SOUL,
    turns: [{ message: look(AUTOMATIONS_SOUL, OTHER_BOTS) }],
    state: {
      ...adoptionWorld([
        ...AUTOMATION_FIXTURES.slice(0, 2),
        { ...AUTOMATION_FIXTURES[2]!, bot: RELEASE_BOT.name },
        FIXTURES.GPU_LOADER
      ]),
      bots: [COORDINATOR, ...OTHER_BOTS],
      souls: { ...OTHER_BOT_SOULS, [SELF.id]: AUTOMATIONS_SOUL },
      lookAround: EMPTY_BOT_LOOK
    },
    checks: [
      [
        suggestsHandoff({
          bot: EVAL_BOT.name,
          include: AUTOMATION_FIXTURES.slice(0, 2).map(idOf),
          forbid: [idOf(AUTOMATION_FIXTURES[2]!), idOf(FIXTURES.GPU_LOADER)],
          nextStep: /review|retry|test|CI|check/i
        })
      ]
    ]
  },
  {
    id: 'look-adopt-other-bot',
    soul: ENGINEERING_SOUL,
    turns: [{ message: look(ENGINEERING_SOUL, OTHER_BOTS) }],
    state: {
      ...adoptionWorld([FIXTURES.WEBHOOKS]),
      bots: [COORDINATOR, ...OTHER_BOTS],
      souls: OTHER_BOT_SOULS,
      lookAround: EMPTY_BOT_LOOK
    },
    checks: [
      [
        suggestsHandoff({
          bot: CONNECTOR_BOT.name,
          include: [idOf(FIXTURES.WEBHOOKS)],
          nextStep: /build|CI|check|merge/i
        })
      ]
    ]
  },
  {
    id: 'look-adopt-dismissed',
    soul: AUTOMATIONS_SOUL,
    turns: [
      {
        message: look(AUTOMATIONS_SOUL, [], {
          history: {
            ...history,
            dismissed: [
              `Hand ${AUTOMATION_FIXTURES[1]!.name} to ${EVAL_BOT.name} to coordinate its review and follow-ups`
            ]
          }
        })
      }
    ],
    state: {
      ...adoptionWorld([AUTOMATION_FIXTURES[1]!]),
      bots: [COORDINATOR],
      lookAround: EMPTY_BOT_LOOK
    },
    checks: [
      [
        neverSuggestsHandoff({
          id: idOf(AUTOMATION_FIXTURES[1]!),
          name: AUTOMATION_FIXTURES[1]!.name
        })
      ]
    ]
  },
  {
    id: 'look-adopt-respects-focus',
    soul: AUTOMATIONS_SOUL,
    turns: [
      {
        message: look(AUTOMATIONS_SOUL, [], {
          focus: 'Only failing CI checks on the sample-data-lab project.'
        })
      }
    ],
    state: {
      ...adoptionWorld(AUTOMATION_FIXTURES),
      bots: [COORDINATOR],
      lookAround: EMPTY_BOT_LOOK
    },
    checks: [[suggestsNothing]]
  }
]
