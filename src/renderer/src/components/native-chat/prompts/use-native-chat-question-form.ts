import {
  askAcceptsEmptyAnswer,
  askTypedText
} from '../../../../../shared/native-chat/input/questions/native-chat-ask-card-rules'
import { useEffect, useState } from 'react'
import type { AgentJournalFreeTextInput } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import type { AskPrompt } from '../../../../../shared/native-chat/input/questions/native-chat-ask-types'
import { useNativeChatViewMemory } from '../pane/ownership/native-chat-view-memory'
import {
  useReportNativeChatQuestionDraft,
  type NativeChatQuestionCardDraft
} from './NativeChatQuestionCardParts'

// Reserve a non-option index so single-select holds either an option or typed text.
const TYPED_ANSWER = -1

type QuestionForm = { index: number; selections: number[][]; otherText: string[] }

// Answered or cancelled forms are never told they're done (a Cancel the host refuses keeps the card); keeping only
// the newest few bounds them per chat.
const QUESTION_FORMS = 'question-form:'
const MAX_KEPT_QUESTION_FORMS = 4

/** The card's step, picks and typed text, kept with its chat tab under the prompt's identity when it has one. */
export function useNativeChatQuestionForm({
  prompt,
  freeTextInputs,
  cancelPendingPick,
  draft,
  memoryKey
}: {
  prompt: AskPrompt
  cancelPendingPick: () => void
  freeTextInputs?: readonly (AgentJournalFreeTextInput | undefined)[]
  draft?: NativeChatQuestionCardDraft
  memoryKey?: string
}) {
  const memory = useNativeChatViewMemory<QuestionForm>(
    memoryKey === undefined ? undefined : `${QUESTION_FORMS}${memoryKey}`,
    MAX_KEPT_QUESTION_FORMS
  )
  const [index, setIndex] = useState(() => memory.saved?.index ?? 0)
  // Use indices because labels can repeat and the agent commits numbered rows.
  const [selections, setSelections] = useState<number[][]>(
    () => draft?.selections ?? memory.saved?.selections ?? prompt.questions.map(() => [])
  )
  const [otherText, setOtherText] = useState<string[]>(
    () =>
      draft?.otherText ??
      memory.saved?.otherText ??
      prompt.questions.map((_, qi) => freeTextInputs?.[qi]?.initialValue ?? '')
  )
  useReportNativeChatQuestionDraft(draft, selections, otherText)
  const { write } = memory
  useEffect(() => write({ index, selections, otherText }), [write, index, selections, otherText])
  const acceptsEmpty = (qi: number): boolean =>
    askAcceptsEmptyAnswer(prompt.questions[qi], freeTextInputs?.[qi])
  const typedText = (qi: number, oth = otherText): string =>
    askTypedText(oth[qi] ?? '', freeTextInputs?.[qi])

  // Picking an option deselects typed text without erasing it from the field.
  const typedAnswerChosen = (qi: number, sel = selections, oth = otherText): boolean =>
    acceptsEmpty(qi) || ((sel[qi] ?? []).includes(TYPED_ANSWER) && typedText(qi, oth).length > 0)

  const chooseTypedAnswer = (qi: number): void => {
    setSelections((prev) => {
      const cur = prev[qi] ?? []
      if (cur.includes(TYPED_ANSWER)) {
        return prev
      }
      const chosen = prompt.questions[qi]?.multiSelect ? [...cur, TYPED_ANSWER] : [TYPED_ANSWER]
      return prev.map((s, i) => (i === qi ? chosen : s))
    })
  }

  const pickedOptions = (qi: number, sel = selections): number[] =>
    (sel[qi] ?? []).filter((choice) => choice !== TYPED_ANSWER)
  const setOther = (qi: number, value: string): void => {
    cancelPendingPick()
    setOtherText((prev) => {
      const next = [...prev]
      next[qi] = value
      return next
    })
    if (value.trim().length > 0) {
      chooseTypedAnswer(qi)
    }
  }

  return {
    index,
    setIndex,
    selections,
    setSelections,
    otherText,
    setOther,
    typedAnswerChosen,
    typedText,
    chooseTypedAnswer,
    pickedOptions,
    acceptsEmpty
  }
}
