import { defineFixture } from '../../../component-fixtures/component-fixture'
import { fixtureCos } from '../../../component-fixtures/fixture-bot-panel'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import type { BotItemEvent } from '../../../../../shared/bots/bot-items'
import { BotItemActivityList } from './BotItemActivityList'

const AT = new Date(2026, 10, 20, 15, 56).getTime()
const bot = { ...fixtureCos, name: 'Release helper' }
const item = makeTestBotItem(941, {
  title: 'Run the staging migration',
  owner: { botId: fixtureCos.id, name: 'Release helper' },
  status: 'working'
})
const minutes = (n: number): number => AT + n * 60_000
const knotport = { kind: 'knotport' as const, why: 'usage-limit' }

// Knotport's own moves to and from Waiting between a bot comment and an owner comment.
const events: BotItemEvent[] = [
  {
    id: 'o1',
    kind: 'commented',
    actor: { kind: 'bot', botId: fixtureCos.id, chatId: 'chat-home' },
    data: { text: 'Started the staging migration; checks run next.' },
    at: minutes(0)
  },
  {
    id: 'o2',
    kind: 'status',
    actor: knotport,
    data: { from: 'working', to: 'waiting', note: 'Claude usage limit reached' },
    at: minutes(5)
  },
  {
    id: 'o3',
    kind: 'commented',
    actor: { kind: 'owner' },
    data: { text: 'Fine to pick it back up after the reset.' },
    at: minutes(9)
  },
  {
    id: 'o4',
    kind: 'status',
    actor: knotport,
    data: { from: 'waiting', to: 'working' },
    at: minutes(60)
  }
]

export const betweenComments = defineFixture({
  width: 520,
  render: () => (
    <div className="bg-sidebar px-3.5 py-3">
      <BotItemActivityList bot={bot} item={item} events={events} />
    </div>
  )
})

const systemComment = (id: string, why: string, text: string, at: number): BotItemEvent => ({
  id,
  kind: 'commented',
  actor: { kind: 'knotport', why },
  data: { text },
  at: minutes(at)
})

// Everything Knotport itself writes as a comment: check-backs fold to one line, the rest stay whole.
const comments: BotItemEvent[] = [
  events[0]!,
  systemComment(
    's1',
    'check_back',
    'Checking back: item 941 has been In progress 33 minutes with nothing running for it. Reversible local work needs no leave: start it now, deliver it if it is finished, set Waiting with a wake, or ask on the item as Needs you only at a real gate.',
    33
  ),
  systemComment('s2', 'pr_watch', 'Pull request #128 was merged.', 40),
  systemComment(
    's3',
    'worker-start',
    'This worker started in a terminal because chat could not open.',
    45
  ),
  systemComment('s4', 'goal-conflict', 'Another goal is already running in this chat.', 50),
  events[2]!,
  systemComment(
    's5',
    'check_back',
    'Checking back: item 941 has been Waiting 4h with nothing set to wake you for it. Check what it waits on now. If that came, move it on or deliver it; if it waits on your owner, ask on the item as Needs you; otherwise set a wake (`automations watch-pr --item 941` or `automations create --item 941 --once --by <time>`).',
    300
  )
]

function SystemComments(): React.JSX.Element {
  return (
    <div className="bg-sidebar px-3.5 py-3">
      <BotItemActivityList bot={bot} item={item} events={comments} />
    </div>
  )
}

export const systemComments = defineFixture({ width: 520, render: () => <SystemComments /> })
export const systemCommentsNarrow = defineFixture({ width: 280, render: () => <SystemComments /> })
export const systemCommentsPanel = defineFixture({ width: 380, render: () => <SystemComments /> })
