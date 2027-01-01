// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { botItemQuestionShape } from '../../../../../shared/bots/bot-item-ask'
import { BotItemQuestionLines } from './BotItemQuestionLines'
import { MirroredTaskCard } from './MirroredTaskCard'
import { makeSharedView } from './shared-task.test-fixture'

afterEach(cleanup)

const PROMPTS = ['Which theme opens first?', 'What happens to an old draft?', 'Who reviews it?']

function questionLines(prompts: string[], waiting: boolean) {
  const shape = botItemQuestionShape({
    text: 'Plan',
    ask: { questions: prompts.map((prompt) => ({ prompt, options: [{ label: 'Yes' }] })) }
  })
  return <BotItemQuestionLines shape={shape} askId="q1" waiting={waiting} />
}

function mirroredCard(prompts: string[]) {
  const view = makeSharedView()
  const lines = prompts.map((question) => ({ question, options: [], answered: false }))
  return (
    <TooltipProvider>
      <MirroredTaskCard
        view={{ ...view, question: { ...view.question!, lines } }}
        reciprocal={false}
      />
    </TooltipProvider>
  )
}

/** The nearest size and line height set on an element or around it: what its text is drawn in. */
function typeOf(element: Element): (string | undefined)[] {
  return [/^text-(\[[\d.]+px\]|2xs|xs|sm|base|lg)$/, /^leading-/].map((pattern) => {
    for (let at: Element | null = element; at; at = at.parentElement) {
      const found = [...at.classList].find((name) => pattern.test(name))
      if (found) {
        return found
      }
    }
    return undefined
  })
}

const numbers = (): Element[] => [...document.querySelectorAll('[data-bot-item-question-number]')]

it.each([
  ['an open ask', questionLines(PROMPTS, true)],
  ['a closed ask', questionLines(PROMPTS, false)],
  ['an ask mirrored from another task', mirroredCard(PROMPTS)]
])('draws each number of %s in the type of its question, outside the wrapping words', (_, card) => {
  render(card)
  expect(numbers().map((number) => number.textContent)).toEqual(['1.', '2.', '3.'])
  PROMPTS.forEach((prompt, index) => {
    const number = numbers()[index]!
    const question = screen.getByText(prompt)
    const [size, leading] = typeOf(question)
    expect(size).toBeDefined()
    expect(leading).toBeDefined()
    expect(typeOf(number)).toEqual([size, leading])
    // Its own column: a float would let a third line run back under the number.
    expect(number.parentElement!.className).toMatch(/\bflex\b.*\bitems-baseline\b/)
    expect(number.className).toMatch(/\bshrink-0\b.*\btabular-nums\b/)
    expect(number.nextElementSibling!.contains(question)).toBe(true)
  })
})

it('numbers no question asked alone', () => {
  render(questionLines(['Which region?'], true))
  render(mirroredCard(['Which region?']))
  expect(screen.getAllByText('Which region?')).toHaveLength(2)
  expect(numbers()).toEqual([])
})
