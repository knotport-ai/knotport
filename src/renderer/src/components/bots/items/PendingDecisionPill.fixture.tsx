import { defineFixture } from '../../../component-fixtures/component-fixture'
import type { ChatNeedsYouEntry } from './chat-needs-you'
import { PendingDecisionPill } from './PendingDecisionPill'
import { makeSharedView } from './shared-task.test-fixture'

function entry(
  number: number,
  title: string,
  rest: Partial<Pick<ChatNeedsYouEntry, 'intent' | 'delivery' | 'from'>> = {}
): ChatNeedsYouEntry {
  return {
    key: `item-${number}`,
    ask: `ask-${number}`,
    number,
    title,
    intent: 'decision',
    delivery: false,
    from: null,
    open: { kind: 'shared', view: makeSharedView() },
    ...rest
  }
}

const ENTRIES = [
  entry(131, 'Pick the release channel'),
  entry(
    128,
    'Decide whether the offline map cache should expire after seven days or stay until the device runs low on space'
  ),
  entry(
    127,
    'Choose between one shared export queue and a separate queue for each workspace before the pilot starts',
    { from: 'Specialist' }
  ),
  entry(
    119,
    'Confirm the retry limit for uploads that stall on a slow connection and what the person sees meanwhile'
  ),
  entry(96, 'Onboarding copy refresh', { intent: 'verify', delivery: true }),
  entry(
    94,
    'Keyboard shortcuts for moving between split panes, including the ones people can change themselves',
    { intent: 'verify', delivery: true }
  )
]

/** Six waiting items: titles that fit, titles that fade, and rows that also carry a tag. */
export const list = defineFixture({
  width: 720,
  render: () => (
    <div className="flex h-96 flex-col justify-end">
      <PendingDecisionPill entries={ENTRIES} />
    </div>
  ),
  interact: (frame) => {
    frame.querySelector<HTMLElement>('[data-decision-needed-pill]')!.click()
  }
})
