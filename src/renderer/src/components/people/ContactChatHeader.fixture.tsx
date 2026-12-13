import { defineFixture } from '../../component-fixtures/component-fixture'
import { fixtureContacts } from '../../component-fixtures/fixture-people'
import { ContactChatHeader } from './ContactChatHeader'
import { PrivateModeHeaderControl } from './private-mode/PrivateModeHeaderControl'

const PEER = fixtureContacts(1)[0]!
const noop = (): void => {}

export const standard = defineFixture({
  width: 680,
  render: () => (
    <div className="relative h-16 bg-chat-canvas text-chat-foreground">
      <ContactChatHeader
        person={PEER}
        light
        peerUnavailable={false}
        privateModeControl={
          <PrivateModeHeaderControl
            enabled={false}
            activeTransport="offline_queued"
            trustState="UNPINNED"
            onToggle={noop}
            onOpenSafetyVerification={noop}
          />
        }
      />
    </div>
  )
})

export const incomingPrivate = defineFixture({
  width: 680,
  render: () => (
    <div className="relative h-24 bg-chat-canvas text-chat-foreground">
      <ContactChatHeader
        person={PEER}
        light
        peerUnavailable={false}
        privateModeActive={false}
        peerPrivateActive
        onSwitchToPrivate={noop}
        privateModeControl={
          <PrivateModeHeaderControl
            enabled={false}
            peerPrivateActive
            activeTransport="stateless_relay"
            trustState="TOFU_PINNED"
            onToggle={noop}
            onOpenSafetyVerification={noop}
          />
        }
      />
    </div>
  )
})

export const activePrivate = defineFixture({
  width: 680,
  render: () => (
    <div className="relative h-16 bg-chat-canvas text-chat-foreground">
      <ContactChatHeader
        person={PEER}
        light
        peerUnavailable={false}
        privateModeActive
        peerPrivateActive
        privateModeControl={
          <PrivateModeHeaderControl
            enabled
            peerPrivateActive
            activeTransport="stateless_relay"
            trustState="VERIFIED"
            boundDeviceLabel="macbook-pro"
            onToggle={noop}
            onOpenSafetyVerification={noop}
          />
        }
      />
    </div>
  )
})
