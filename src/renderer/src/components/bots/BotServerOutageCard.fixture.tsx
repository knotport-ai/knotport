import { defineFixture } from '../../component-fixtures/component-fixture'
import { BotServerOutageCard } from './BotServerOutageCard'

// The composer's slot at the foot of a chat, with transcript text behind the notice.
function ChatFoot({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="flex h-44 flex-col justify-end bg-background">
      <p className="px-6 pb-4 text-sm text-foreground">
        The last reply stays readable while the server is away. Retries run on their own, and
        sending comes back when the connection does.
      </p>
      {children}
    </div>
  )
}

export const reconnecting = defineFixture({
  width: 720,
  render: () => (
    <ChatFoot>
      <BotServerOutageCard
        outage={{
          kind: 'reconnecting',
          environmentId: 'fixture-host',
          hostLabel: 'Local Mac',
          canReconnect: false
        }}
      />
    </ChatFoot>
  )
})

export const offline = defineFixture({
  width: 720,
  render: () => (
    <ChatFoot>
      <BotServerOutageCard
        outage={{
          kind: 'offline',
          environmentId: 'fixture-host',
          hostLabel: 'Studio Mac',
          canReconnect: true
        }}
      />
    </ChatFoot>
  )
})
