// Cosmos fixtures for 1:1 Private Mode UI: active timeline + transport badge,
// key-change blocking interstitial, and safety number verification dialog.
import { useState } from 'react'
import { defineFixture } from '../../../component-fixtures/component-fixture'
import { FIXTURE_NOW, fixtureContacts } from '../../../component-fixtures/fixture-people'
import { OnlinePresenceDot, PersonAvatar } from '../PersonAvatar'
import { PrivateModeChatPane } from './PrivateModeChatPane'
import { PrivateModeHeaderControl } from './PrivateModeHeaderControl'
import { PrivateSafetyNumberDialog } from './PrivateSafetyNumberDialog'
import type { PrivateModeClient } from './private-mode-rpc'
import {
  MAX_RELAY_FILE_BYTES,
  type PrivateChatMessage,
  type PrivateFileAttachmentItem,
  type PrivatePeerStatus,
  type PrivateSafetyFingerprint
} from './private-mode-types'

const PEER = fixtureContacts(1)[0]!
const PEER_ENDPOINT = `person:${PEER.id}:macbook-pro`

const SEEDED_FINGERPRINT: PrivateSafetyFingerprint = {
  localEndpointId: 'person:acct_me:studio-mac',
  peerEndpointId: PEER_ENDPOINT,
  safetyNumber: '19482 77310 50294 88123 64019 32751 90418 11267 45803 73920 61548 28094',
  hexFingerprint: '9f4a 2c18 d7e0 5b31 84ac 6e29 1f0d 73b5',
  peerFingerprint: 'fp-riya-macbook-pro',
  trustState: 'TOFU_PINNED',
  verifiedAt: null
}

const SEEDED_MESSAGES: PrivateChatMessage[] = [
  {
    messageId: 'pmsg-1',
    peerEndpointId: PEER_ENDPOINT,
    direction: 'incoming',
    senderEndpointId: PEER_ENDPOINT,
    recipientEndpointId: 'person:acct_me:studio-mac',
    body: 'Switched to Private mode — sharing the production signing rotation notes here.',
    replyToMessageId: null,
    envelopeId: 'env-1',
    deliveryState: 'received',
    transport: 'direct_lan',
    createdAt: new Date(FIXTURE_NOW - 8 * 60_000).toISOString()
  },
  {
    messageId: 'pmsg-2',
    peerEndpointId: PEER_ENDPOINT,
    direction: 'outgoing',
    senderEndpointId: 'person:acct_me:studio-mac',
    recipientEndpointId: PEER_ENDPOINT,
    body: 'Got it. Uploading the encrypted key ceremony checklist now.',
    replyToMessageId: null,
    envelopeId: 'env-2',
    deliveryState: 'sent',
    transport: 'direct_lan',
    createdAt: new Date(FIXTURE_NOW - 5 * 60_000).toISOString()
  },
  {
    messageId: 'pmsg-3',
    peerEndpointId: PEER_ENDPOINT,
    direction: 'outgoing',
    senderEndpointId: 'person:acct_me:studio-mac',
    recipientEndpointId: PEER_ENDPOINT,
    body: 'Queued follow-up for when your laptop wakes back up.',
    replyToMessageId: null,
    envelopeId: 'env-3',
    deliveryState: 'queued_offline',
    transport: 'offline_queued',
    createdAt: new Date(FIXTURE_NOW - 1 * 60_000).toISOString()
  }
]

const SEEDED_FILES: PrivateFileAttachmentItem[] = [
  {
    transferId: 'ft-1',
    fileName: 'key-ceremony-checklist.pdf',
    mimeType: 'application/pdf',
    totalBytes: 2_450_120,
    fileSha256: '8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92',
    status: 'sent',
    transport: 'direct_lan',
    progressPercent: 100,
    createdAt: new Date(FIXTURE_NOW - 4 * 60_000).toISOString()
  },
  {
    transferId: 'ft-2',
    fileName: 'raw-model-weights.tar.zst',
    mimeType: 'application/zstd',
    totalBytes: MAX_RELAY_FILE_BYTES + 48 * 1024 * 1024,
    fileSha256: null,
    status: 'error',
    transport: 'stateless_relay',
    progressPercent: 0,
    errorCode: 'FILE_REQUIRES_DIRECT_TRANSPORT',
    createdAt: new Date(FIXTURE_NOW - 2 * 60_000).toISOString()
  }
]

const fixtureClient: PrivateModeClient = {
  getStatus: async () => ({
    localEndpointId: 'person:acct_me:studio-mac',
    peerEndpointId: PEER_ENDPOINT,
    activeTransport: 'direct_lan',
    trustState: 'VERIFIED',
    pendingOutboxCount: 1
  }),
  listPrivateMessages: async () => SEEDED_MESSAGES,
  sendPrivateMessage: async ({ body }) => ({
    message: {
      messageId: `pmsg-${Date.now()}`,
      peerEndpointId: PEER_ENDPOINT,
      direction: 'outgoing',
      senderEndpointId: 'person:acct_me:studio-mac',
      recipientEndpointId: PEER_ENDPOINT,
      body,
      replyToMessageId: null,
      envelopeId: `env-${Date.now()}`,
      deliveryState: 'sent',
      transport: 'direct_lan',
      createdAt: new Date(FIXTURE_NOW).toISOString()
    },
    activeTransport: 'direct_lan',
    delivered: true
  }),
  sendPrivateFile: async () => ({
    transferId: `ft-${Date.now()}`,
    totalChunks: 1,
    fileSha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    activeTransport: 'direct_lan',
    delivered: true
  }),
  getSafetyFingerprint: async () => SEEDED_FINGERPRINT,
  verifyPeerKey: async () => ({
    peer: { trustState: 'VERIFIED', verifiedAt: new Date(FIXTURE_NOW).toISOString() }
  })
}

function PrivateChatFixtureShell({
  initialStatus,
  messages,
  files
}: {
  initialStatus: PrivatePeerStatus
  messages: PrivateChatMessage[]
  files: PrivateFileAttachmentItem[]
}): React.JSX.Element {
  const [status, setStatus] = useState<PrivatePeerStatus>(initialStatus)
  const [safetyOpen, setSafetyOpen] = useState(false)

  return (
    <div className="flex h-[680px] flex-col bg-chat-canvas text-chat-foreground">
      <div className="flex shrink-0 items-center gap-2.5 border-b border-border/50 px-4 py-2">
        <PersonAvatar face={PEER.face} name={PEER.name} className="size-7 text-xs" />
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 truncate text-sm font-semibold leading-tight text-chat-foreground-strong">
              {PEER.name}
            </span>
            <OnlinePresenceDot online />
          </div>
          <div className="text-xs text-muted-foreground">Online</div>
        </div>
        <div className="ml-auto flex items-center gap-1">
          <PrivateModeHeaderControl
            enabled
            activeTransport={status.activeTransport}
            trustState={status.trustState}
            boundDeviceLabel="macbook-pro"
            onToggle={() => {}}
            onOpenSafetyVerification={() => setSafetyOpen(true)}
          />
        </div>
      </div>

      {/* The chat surface the app mounts this pane in: the dock fits itself to it. */}
      <div data-native-chat-root="true" className="relative flex min-h-0 flex-1 flex-col">
        <PrivateModeChatPane
          person={PEER}
          peerEndpointId={PEER_ENDPOINT}
          status={status}
          client={fixtureClient}
          initialMessages={messages}
          initialFiles={files}
          safetyDialogOpen={safetyOpen}
          onSafetyDialogOpenChange={setSafetyOpen}
          onStatusChange={setStatus}
        />
      </div>
    </div>
  )
}

export const activeDirectTimeline = defineFixture({
  width: 820,
  render: () => (
    <PrivateChatFixtureShell
      initialStatus={{
        localEndpointId: 'person:acct_me:studio-mac',
        peerEndpointId: PEER_ENDPOINT,
        activeTransport: 'direct_lan',
        trustState: 'VERIFIED',
        pendingOutboxCount: 1
      }}
      messages={SEEDED_MESSAGES}
      files={SEEDED_FILES}
    />
  )
})

export const keyChangedBlocked = defineFixture({
  width: 820,
  render: () => (
    <PrivateChatFixtureShell
      initialStatus={{
        localEndpointId: 'person:acct_me:studio-mac',
        peerEndpointId: PEER_ENDPOINT,
        activeTransport: 'stateless_relay',
        trustState: 'KEY_CHANGED',
        pendingOutboxCount: 0
      }}
      messages={SEEDED_MESSAGES.slice(0, 2)}
      files={[]}
    />
  )
})

export const safetyNumberDialog = defineFixture({
  width: 560,
  render: () => (
    <div className="h-[480px] bg-chat-canvas p-4">
      <PrivateSafetyNumberDialog
        open
        peerName={PEER.name}
        peerEndpointId={PEER_ENDPOINT}
        fingerprint={SEEDED_FINGERPRINT}
        onOpenChange={() => {}}
        onVerify={() => {}}
      />
    </div>
  )
})
