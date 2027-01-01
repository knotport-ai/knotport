import { NotificationCardStack } from '@/components/notifications/NotificationCardStack'
import { defineFixture } from '../../../component-fixtures/component-fixture'
import { BotWorkersIntroCardBody } from './BotWorkersIntroCardBody'

const noop = (): void => {}

/** Over a chat, where the card must stand out. */
export const card = defineFixture({
  width: 760,
  render: () => (
    // A transform makes the frame the containing block, so the fixed stack lands inside the shot.
    <div className="relative h-[420px] bg-background [transform:translateZ(0)]">
      <div className="space-y-4 p-8 text-sm text-foreground">
        {Array.from({ length: 10 }, (_, line) => (
          <p key={line}>I started a worker on the paper check. I will tell you what it finds.</p>
        ))}
      </div>
      <NotificationCardStack>
        <BotWorkersIntroCardBody onOpenSettings={noop} onDismiss={noop} />
      </NotificationCardStack>
    </div>
  )
})
