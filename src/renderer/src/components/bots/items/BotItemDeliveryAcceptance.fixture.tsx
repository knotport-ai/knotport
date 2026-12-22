import { useRef } from 'react'
import { defineFixture } from '../../../component-fixtures/component-fixture'
import { fixtureCos } from '../../../component-fixtures/fixture-bot-panel'
import { botItemDeliveryAsk } from '../../../../../shared/bots/bot-item-delivery'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import type { BotItemEvent } from '../../../../../shared/bots/bot-items'
import { BotItemCommentCard } from './BotItemCommentCard'

const bot = { ...fixtureCos, name: 'Release helper' }
const item = makeTestBotItem(571, { title: 'Review the release packet', status: 'needs_you' })

function DeliveryAcceptance(): React.JSX.Element {
  const reply = useRef<HTMLTextAreaElement>(null)
  const delivery: BotItemEvent = {
    id: 'e42',
    kind: 'commented',
    actor: { kind: 'bot', botId: bot.id, chatId: 'chat-home' },
    at: new Date(2026, 10, 20, 14, 58).getTime(),
    data: { ask: botItemDeliveryAsk('The release packet is ready for your review.') }
  }
  const names = [
    'Release packet.pdf',
    'Source archive.zip',
    'Review notes.md',
    'Release preview.html',
    'Check results.csv'
  ]
  delivery.data.text = names
    .map(
      (name) => `@"/fixture/agent-session-attachments/00000000-0000-4000-8000-000000000001/${name}"`
    )
    .join('\n')
  return (
    <div className="flex flex-col bg-sidebar px-4 py-3">
      <BotItemCommentCard
        bot={bot}
        item={item}
        entry={{ event: delivery, waiting: true }}
        quickReplies={{
          send: () => {},
          edit: () => {},
          restore: () => true,
          type: () => reply.current?.focus(),
          dismiss: () => {}
        }}
      />
      <textarea
        ref={reply}
        aria-label="Reply"
        placeholder="Reply…"
        className="mt-3 w-full resize-none rounded-lg bg-background px-3 py-2 text-[13px] text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        rows={2}
      />
    </div>
  )
}

/** Isolated component fixture with synthetic delivery files and a focusable reply field. */
export const deliveryAcceptance = defineFixture({
  width: 490,
  render: () => <DeliveryAcceptance />
})
