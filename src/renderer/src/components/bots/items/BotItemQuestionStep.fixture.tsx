import { useState } from 'react'
import { defineFixture } from '../../../component-fixtures/component-fixture'
import type { BotItemQuestionShape } from '../../../../../shared/bots/bot-item-ask'
import {
  botItemHeldAnswer,
  type BotItemHeldAnswer
} from '../../../../../shared/bots/bot-item-held-answers'
import { BotItemQuestionStep, BotItemAnswerLine } from './BotItemQuestionStep'
import { BOT_ITEM_OPEN_QUESTION_BLOCK, BOT_ITEM_OPEN_QUESTION_TEXT } from './BotItemQuickReplyRows'
import { BotItemHeldAnswerAttachments, botItemShownAnswer } from './BotItemFoldedAnswer'
import type { BotItemQuestionSteps, BotItemQuickReplyActions } from './use-bot-item-question-steps'

const two: BotItemQuestionShape = {
  body: '',
  decisions: [
    {
      question: 'Ship the new sidebar to everyone?',
      replies: [
        { label: 'Ship it', recommended: true },
        { label: 'Beta first', recommended: false }
      ]
    },
    {
      question: 'Keep the old layout as an option?',
      replies: [
        { label: 'Yes, for a month', recommended: true },
        { label: 'No', recommended: false }
      ]
    }
  ]
}
const four: BotItemQuestionShape = {
  body: '',
  decisions: [
    ...two.decisions,
    {
      question: 'Who reviews the follow-up?',
      replies: [
        { label: 'Design', recommended: false },
        { label: 'Me', recommended: true }
      ]
    },
    {
      question: 'When should it go out?',
      replies: [
        { label: 'Today', recommended: false },
        { label: 'Next release', recommended: true },
        { label: 'After the beta', recommended: false }
      ]
    }
  ]
}
const long: BotItemQuestionShape = {
  body: '',
  decisions: [
    {
      question:
        'Ship the new sidebar to everyone now that the checks are green and both reviews passed on the same build?',
      replies: [
        { label: 'Ship it', recommended: true },
        { label: 'Beta first', recommended: false }
      ]
    },
    two.decisions[1]!
  ]
}
// A long answer: its label is cut short, and the answer wraps to 2 lines at most.
const longAnswer: BotItemQuestionShape = {
  body: '',
  decisions: [
    {
      question: long.decisions[0]!.question,
      replies: [
        {
          label: 'Beta first, then everyone after two weeks of feedback from the testers',
          recommended: false
        },
        { label: 'Ship it', recommended: true }
      ]
    },
    two.decisions[1]!
  ]
}
// A question with no quick replies: answered in your own words.
const ownWords: BotItemQuestionShape = {
  body: '',
  decisions: [two.decisions[0]!, { question: 'Anything to tell the testers?', replies: [] }]
}

const actions: BotItemQuickReplyActions = {
  send: () => {},
  edit: () => {},
  restore: () => true,
  type: () => {}
}

// Simulate individual acknowledgements in the component gallery.
function Card({
  shape,
  picked,
  answered = shape.decisions.map(() => null)
}: {
  shape: BotItemQuestionShape
  picked: readonly (string | BotItemHeldAnswer | null)[]
  answered?: readonly (string | null)[]
}) {
  const [shown, setShown] = useState(() => picked.map((pick, i) => answered[i] ?? pick))
  const [drafts, setDrafts] = useState<(BotItemHeldAnswer | null)[]>([])
  const steps: BotItemQuestionSteps = {
    askId: 'q1',
    lines: shape.decisions.flatMap((_, i) => (shown[i] ? [] : [i])),
    pick: (i, words) => {
      setShown((old) => old.map((v, j) => (j === i ? words : v)))
      return null
    },
    bind: () => {}
  }
  return (
    <div className="space-y-1.5 bg-card px-3.5 py-3">
      {shape.decisions.map((decision, index) => {
        const answer = shown[index]
        if (answer) {
          const { words, images, files } = botItemShownAnswer(answer)
          return (
            <div key={decision.question}>
              <BotItemAnswerLine question={decision.question} words={words} />
              <BotItemHeldAnswerAttachments images={images} files={files} />
            </div>
          )
        }
        return (
          <div key={decision.question}>
            <div className={BOT_ITEM_OPEN_QUESTION_TEXT}>{decision.question}</div>
            <div className={BOT_ITEM_OPEN_QUESTION_BLOCK}>
              <BotItemQuestionStep
                decision={decision}
                index={index}
                actions={{ ...actions, steps }}
                draft={drafts[index]}
                save={(draft) =>
                  setDrafts((old) =>
                    shape.decisions.map((_, j) => (j === index ? draft : (old[j] ?? null)))
                  )
                }
              />
            </div>
          </div>
        )
      })}
    </div>
  )
}

const none = (shape: BotItemQuestionShape) => shape.decisions.map(() => null)

export const twoNone = defineFixture({
  width: 300,
  render: () => <Card shape={two} picked={none(two)} />
})
export const twoPartial = defineFixture({
  width: 300,
  render: () => <Card shape={two} picked={['Ship it', null]} />
})
export const twoAll = defineFixture({
  width: 300,
  render: () => <Card shape={two} picked={['Beta first', 'No']} />
})
export const twoPartialWide = defineFixture({
  width: 600,
  render: () => <Card shape={two} picked={['Ship it', null]} />
})
export const fourNone = defineFixture({
  width: 300,
  render: () => <Card shape={four} picked={none(four)} />
})
export const fourPartial = defineFixture({
  width: 300,
  render: () => <Card shape={four} picked={['Ship it', null, 'Me', null]} />
})
export const fourAll = defineFixture({
  width: 300,
  render: () => <Card shape={four} picked={['Ship it', 'No', 'Design', 'After the beta']} />
})
export const fourNoneWide = defineFixture({
  width: 600,
  render: () => <Card shape={four} picked={none(four)} />
})
export const fourPartialWide = defineFixture({
  width: 600,
  render: () => <Card shape={four} picked={['Ship it', null, 'Me', null]} />
})
export const fourAllWide = defineFixture({
  width: 600,
  render: () => <Card shape={four} picked={['Ship it', 'No', 'Design', 'After the beta']} />
})
// A long answered question next to an open question.
export const longFolded = defineFixture({
  width: 300,
  render: () => <Card shape={long} picked={['Beta first', null]} />
})
export const longFoldedWide = defineFixture({
  width: 600,
  render: () => <Card shape={long} picked={['Beta first', null]} />
})
export const longTypedAnswer = defineFixture({
  width: 300,
  render: () => (
    <Card
      shape={two}
      picked={[
        'Ship it to the beta group first, then to everyone after two weeks, but only if the crash rate stays under the current release and support has the new help article ready before the wider rollout.',
        null
      ]}
    />
  )
})
// A line answered, or sent and on its way, folds and stays; the count is of all lines.
export const oneSent = defineFixture({
  width: 300,
  render: () => (
    <Card shape={four} picked={[null, 'No', null, null]} answered={['Ship it', null, null, null]} />
  )
})
export const typeYourAnswer = defineFixture({
  width: 300,
  render: () => <Card shape={ownWords} picked={['Ship it', null]} />
})
// Focus on a remaining open question.
export const sendFocused = defineFixture({
  width: 300,
  render: () => <Card shape={four} picked={['Ship it', null, 'Me', null]} />,
  interact: (frame) => {
    const buttons = [...frame.querySelectorAll<HTMLButtonElement>('button')]
    buttons.at(-1)?.focus({ focusVisible: true })
  }
})
export const longAnswerFolded = defineFixture({
  width: 300,
  render: () => (
    <Card
      shape={longAnswer}
      picked={['Beta first, then everyone after two weeks of feedback from the testers', null]}
    />
  )
})
// A typed answer held with a screenshot and a file: they show under its folded line.
const STORE = '/tmp/agent-session-attachments/0123abcd-0123-4567-89ab-0123456789ab'
export const heldWithFiles = defineFixture({
  width: 300,
  render: () => (
    <Card
      shape={ownWords}
      picked={[
        botItemHeldAnswer(`Beta first, see [Image #1] and @${STORE}/notes.txt`, [
          `${STORE}/screenshot.png`
        ]),
        null
      ]}
    />
  )
})

const multiPair: BotItemQuestionShape = {
  body: '',
  decisions: [
    {
      question: 'Which workspaces should I remove?',
      multi: true,
      replies: [
        { label: 'Workspace A', recommended: true },
        { label: 'Workspace B', recommended: false },
        { label: 'Workspace C', recommended: false }
      ]
    },
    two.decisions[1]!
  ]
}

export const multiFirst = defineFixture({
  width: 300,
  render: () => <Card shape={multiPair} picked={none(multiPair)} />,
  interact: (frame) => {
    const rows = [...frame.querySelectorAll<HTMLElement>('button[aria-pressed]')]
    rows[0]?.click()
    rows[2]?.click()
  }
})
export const multiLast = defineFixture({
  width: 300,
  render: () => <Card shape={multiPair} picked={[null, 'Yes, for a month']} />,
  interact: (frame) => {
    const rows = [...frame.querySelectorAll<HTMLElement>('button[aria-pressed]')]
    rows[0]?.click()
    rows[1]?.click()
  }
})
