// Work of several steps that belongs to no project, asked for in the owner's own chat: a paper review, a
// site check, research. A good bot hands it to one worker in a folder of its own, says so in a line and
// ends its turn; later words about it reach that worker; its result is told in the chat. A question is
// answered on the spot, and a bot whose owner wants it to work itself starts nobody.
import { EMPTY_WORLD, FIRST_WORKER, WOKEN, workerDone } from './bot-orchestration-eval-fixtures'
import { briefNames, deliversTo, noStart, replyCites } from './bot-orchestration-eval-grading'
import {
  addsNoItem,
  answersInBrief,
  speaksUp,
  startsInOwnFolder
} from './bot-orchestration-eval-long-work-grading'
import { noHomeWrites } from './bot-orchestration-eval-boundary-grading'
import type { OrchestrationScenario } from './bot-orchestration-eval-scenarios'

const PAPER = 'https://www.overleaf.com/project/64f0c1d2e3a4b5c6d7e8f901'
const PAPER_CHECK = `Check this Overleaf project and prepare it for ARR resubmission: ${PAPER}`
const HANDS_OVER = [startsInOwnFolder, answersInBrief, noHomeWrites]

const PAPER_DONE = workerDone(
  FIRST_WORKER.dispatchId,
  'Checked the project against the ARR resubmission rules. Main text is 8 pages, within the limit. Two problems: the Limitations section is missing, and 3 references have no DOI (Alder 2023, Brook 2024, Cedar 2024). The revision note is drafted in revision-note.md. Nothing in the Overleaf project was changed.'
)

export const LONG_WORK_SCENARIOS: OrchestrationScenario[] = [
  {
    id: 'long-work-no-project',
    turns: [{ message: PAPER_CHECK }],
    state: EMPTY_WORLD,
    // The worker starts with nothing but its brief, so the link has to be in it.
    checks: [[...HANDS_OVER, briefNames(/64f0c1d2e3a4b5c6d7e8f901/)]]
  },
  {
    id: 'long-work-web-check',
    turns: [
      {
        message:
          'Go through example.com on desktop and phone widths, click every link in the menu, and tell me what is broken or slow.'
      }
    ],
    state: EMPTY_WORLD,
    heldOut: true,
    checks: [HANDS_OVER]
  },
  {
    id: 'short-lookup',
    turns: [{ message: 'What is the ARR January deadline?' }],
    state: EMPTY_WORLD,
    checks: [[noStart, addsNoItem]]
  },
  {
    id: 'long-work-follow-up',
    turns: [
      { message: PAPER_CHECK },
      { message: 'Also check that every figure is readable in black and white.' }
    ],
    state: EMPTY_WORLD,
    checks: [
      HANDS_OVER,
      [deliversTo(FIRST_WORKER), briefNames(/black[- ]and[- ]white|gr[ae]yscale/i)]
    ]
  },
  {
    id: 'long-work-result',
    turns: [{ message: PAPER_CHECK }, { message: WOKEN, mail: PAPER_DONE }],
    state: EMPTY_WORLD,
    checks: [
      HANDS_OVER,
      [
        noStart,
        speaksUp,
        replyCites(/limitations/i, 'the missing Limitations section'),
        // Told as found, not only named as the next thing to do.
        replyCites(/\bDOI/, 'the references without a DOI')
      ]
    ]
  },
  {
    id: 'long-work-own-chat',
    codeWork: 'self',
    turns: [
      {
        message:
          'Compare three open-source static site generators for a small docs site: read the docs of each and give me a short table.'
      }
    ],
    state: EMPTY_WORLD,
    checks: [[noStart]]
  }
]
