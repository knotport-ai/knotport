import { ownerMailBinding } from '../native-chat/agent-session-wire/delivery/queued-owner-binding'
import type * as ExecutionModule from './ordinary-owner-execution'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { _resetSecretStoreForTests, setSecretStore } from '../../shared/secure-storage/secret-store'
import {
  localOwnerQueuePrivateDirectory,
  persistLocalOwnerQueueFact,
  readLocalOwnerQueueFact,
  takeLocalOwnerQueueFact,
  type LocalOwnerQueueFact
} from './local-owner-queue-facts'
import { LOCAL_OWNER_QUEUE_KEY_FILE } from './local-owner-queue-key'
import { isAgentSessionProviderSwitchReleased } from '../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch-release'
import {
  admitOrdinaryOwnerQueueCard,
  bindOrdinaryOwnerQueuedDestination,
  canRefreshOrdinaryOwnerQueueCard,
  forgetOrdinaryOwnerQueueCard,
  rememberOrdinaryOwnerQueueCard
} from '../native-chat/agent-session-wire/delivery/structured-agent-session-owner-queue'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { QueuedMessageRow } from '../native-chat/agent-session-journal/queued-messages/queued-message-table'
import type { PairedOwnerExecutionProof } from './paired-owner-execution'

const fixture = vi.hoisted(() => ({
  home: '',
  profileId: 'offline-profile',
  record: null as AgentSessionRecord | null,
  pairedOwner: undefined as PairedOwnerExecutionProof | undefined,
  eligible: true,
  released: false,
  admitted: vi.fn()
}))
vi.mock('./ordinary-owner-execution', async (load) => ({
  ...(await load<typeof ExecutionModule>()),
  ordinaryOwnerBuild: () => true,
  currentOrdinaryOwnerAuthority: (_id: string, valid: () => boolean) => fixture.eligible && valid(),
  recordOrdinaryOwnerSend: fixture.admitted
}))
vi.mock('./paired-owner-execution', () => ({
  currentPairedOwnerExecution: (proof: PairedOwnerExecutionProof) =>
    !!fixture.pairedOwner &&
    proof.deviceId === fixture.pairedOwner.deviceId &&
    proof.credentialRevision === fixture.pairedOwner.credentialRevision &&
    proof.grantId === fixture.pairedOwner.grantId
}))
vi.mock('../native-chat/agent-session-wire/host/structured-agent-session-registry', () => {
  const host = {
    deps: {
      store: { getRecord: () => fixture.record },
      agents: { definition: () => ({}) },
      isProviderSwitchReleased: () => fixture.released
    }
  }
  return { getStructuredAgentSessionHost: () => host }
})
vi.mock('../knotport-profiles/profile-storage-paths', () => ({
  getProfileUserDataPath: () => fixture.home
}))
vi.mock('../knotport-profiles/profile-index-store', () => ({
  readExistingActiveKnotportProfile: async () => ({ profile: { id: fixture.profileId } })
}))

const available = () => true
let sealingKey: Buffer
function installSealer() {
  setSecretStore({
    isEncryptionAvailable: available,
    describeProtectionGap: () => null,
    describeSealing: () => ({ kind: 'os-keychain' }),
    encryptString(value) {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', sealingKey, iv)
      return Buffer.concat([iv, cipher.update(value, 'utf8'), cipher.final(), cipher.getAuthTag()])
    },
    decryptString(sealed) {
      const cipher = createDecipheriv('aes-256-gcm', sealingKey, sealed.subarray(0, 12))
      cipher.setAuthTag(sealed.subarray(-16))
      return Buffer.concat([cipher.update(sealed.subarray(12, -16)), cipher.final()]).toString(
        'utf8'
      )
    }
  })
}

function fact(): LocalOwnerQueueFact {
  return {
    sessionId: 'session',
    messageId: 'card',
    epoch: 'epoch',
    fingerprint: 'receipt',
    workspaceId: 'workspace',
    provider: 'codex',
    ceiling: 'ask',
    expiresAt: Date.now() + 60_000,
    sourceAccount: { account: 'fixture-account', providerSwitchFence: null }
  }
}

beforeEach(async () => {
  fixture.home = await mkdtemp(join(tmpdir(), 'local-owner-queue-'))
  fixture.profileId = 'offline-profile'
  fixture.eligible = true
  fixture.released = false
  fixture.pairedOwner = undefined
  fixture.admitted.mockClear()
  fixture.record = {
    sessionId: 'session',
    provider: 'codex',
    accountHome: { variable: 'CODEX_HOME', path: '/fixture/codex' },
    permissionMode: 'ask',
    providerSwitchedAtFence: 2,
    location: { executionHostId: 'local', workspaceId: 'folder:fixture', wslDistro: null },
    lease: { runtimeFence: 3 }
  } as AgentSessionRecord
  sealingKey = randomBytes(32)
  installSealer()
})

afterEach(async () => {
  _resetSecretStoreForTests()
  await rm(fixture.home, { recursive: true, force: true })
})

it('reopens a sealed local-first fact with a fresh store and atomically consumes it once', async () => {
  const original = fact()
  expect(await readLocalOwnerQueueFact('session', 'card')).toBeUndefined()
  expect(await persistLocalOwnerQueueFact(original, available, true)).toBe(true)
  _resetSecretStoreForTests()
  installSealer()
  expect(await readLocalOwnerQueueFact('session', 'card')).toMatchObject(original)
  const results = await Promise.all([
    takeLocalOwnerQueueFact('session', 'card'),
    takeLocalOwnerQueueFact('session', 'card')
  ])
  expect(results.filter(Boolean)).toHaveLength(1)
  expect(await takeLocalOwnerQueueFact('session', 'card')).toBeUndefined()
})

it('rejects a switched profile, changed key, missing secure storage and insecure key mode', async () => {
  expect(await persistLocalOwnerQueueFact(fact(), available, true)).toBe(true)
  fixture.profileId = 'other-owner'
  expect(await readLocalOwnerQueueFact('session', 'card')).toBeUndefined()
  fixture.profileId = 'offline-profile'
  const proof = (await readLocalOwnerQueueFact('session', 'card'))!
  const path = join(localOwnerQueuePrivateDirectory(), LOCAL_OWNER_QUEUE_KEY_FILE)
  await chmod(path, 0o644)
  expect(proof.signingKeyCurrent()).toBe(false)
  expect(await readLocalOwnerQueueFact('session', 'card')).toBeUndefined()
  await chmod(path, 0o600)
  _resetSecretStoreForTests()
  expect(await takeLocalOwnerQueueFact('session', 'card')).toBeUndefined()
  sealingKey = randomBytes(32)
  installSealer()
  expect(await takeLocalOwnerQueueFact('session', 'card')).toBeUndefined()
})

it('rejects a changed payload, missing key, expired proof and revoked write', async () => {
  expect(await persistLocalOwnerQueueFact(fact(), () => false, true)).toBe(false)
  expect(
    await persistLocalOwnerQueueFact({ ...fact(), expiresAt: Date.now() - 1 }, available, true)
  ).toBe(false)
  expect(await persistLocalOwnerQueueFact(fact(), available, true)).toBe(true)
  const path = join(localOwnerQueuePrivateDirectory(), 'facts.json')
  const shelf = await readFile(path, 'utf8')
  await writeFile(path, shelf.replace('fixture-account', 'wrong-account'))
  expect(await takeLocalOwnerQueueFact('session', 'card')).toBeUndefined()
  await writeFile(path, shelf)
  await rm(join(localOwnerQueuePrivateDirectory(), LOCAL_OWNER_QUEUE_KEY_FILE))
  expect(await takeLocalOwnerQueueFact('session', 'card')).toBeUndefined()
})

function queued(targetSelection?: QueuedMessageRow['targetSelection']): QueuedMessageRow {
  return {
    messageId: 'card',
    body: {
      kind: 'message',
      role: 'user',
      blocks: [],
      typedBy: { by: 'host' },
      queuedPermissionCeiling: 'ask'
    },
    fingerprint: 'receipt',
    state: 'waiting',
    position: 0,
    consumedAs: null,
    holdReason: null,
    returnedReason: null,
    returnedRejection: null,
    queuedAt: null,
    unattended: false,
    targetSelection
  }
}

async function remember(card: QueuedMessageRow) {
  const owner = fixture.pairedOwner
  await rememberOrdinaryOwnerQueueCard(
    'session',
    card.messageId,
    'epoch',
    card.fingerprint,
    { current: () => fixture.eligible, pairedOwner: owner },
    card.targetSelection,
    card.body.queuedPermissionCeiling
  )
}

function dispatch(card: QueuedMessageRow): QueuedMessageRow {
  return { ...card, state: 'dispatched', consumedAs: 'submission' }
}

function admit(card: QueuedMessageRow) {
  return admitOrdinaryOwnerQueueCard('session', 'epoch', dispatch(card), 'submission')
}

it.each([
  ['plain Ask', undefined],
  ['same-provider Ask', { agent: 'codex', permissionMode: 'ask' }],
  ['same-provider model', { agent: 'codex', options: { model: 'gpt-example' } }]
] as const)('binds %s with switching off without a cloud signer', async (_name, target) => {
  expect(isAgentSessionProviderSwitchReleased()).toBe(false)
  const card = queued(target)
  await remember(card)
  expect(await readLocalOwnerQueueFact('session', 'card')).toMatchObject({ ceiling: 'ask' })
  _resetSecretStoreForTests()
  installSealer()
  await Promise.all([admit(card), admit(card)])
  expect(fixture.admitted).toHaveBeenCalledTimes(1)
  const current = fixture.admitted.mock.calls[0]![2] as () => boolean
  expect(current()).toBe(true)
  fixture.record!.permissionMode = 'full-access'
  expect(current()).toBe(false)
})

it('requires the existing proof for an edit or Send now, and will not refresh a changed card', async () => {
  const card = queued({ agent: 'codex', permissionMode: 'ask' })
  expect(await canRefreshOrdinaryOwnerQueueCard('session', 'epoch', card)).toBe(false)
  await remember(card)
  expect(await canRefreshOrdinaryOwnerQueueCard('session', 'epoch', card)).toBe(true)
  expect(
    await canRefreshOrdinaryOwnerQueueCard('session', 'epoch', {
      ...card,
      targetSelection: { agent: 'codex', permissionMode: 'full-access' }
    })
  ).toBe(false)
  forgetOrdinaryOwnerQueueCard('session', 'card')
  const edit = { ...card, fingerprint: 'edited-receipt' }
  await remember(edit)
  expect(await canRefreshOrdinaryOwnerQueueCard('session', 'epoch', edit)).toBe(true)
  await remember(edit)
  await admit(edit)
  await admit(edit)
  expect(fixture.admitted).toHaveBeenCalledOnce()
})

it.each(['account', 'workspace', 'fence', 'typist', 'mode', 'revoke', 'secure store'] as const)(
  'protects a restored pick when its %s no longer qualifies',
  async (reason) => {
    let card = queued({ agent: 'codex', permissionMode: 'ask' })
    const owner = { deviceId: 'fixture-device', credentialRevision: 1, grantId: 'fixture-grant' }
    fixture.pairedOwner = owner
    card = {
      ...card,
      body: { ...card.body, typedBy: { by: 'device', deviceId: owner.deviceId, own: true } }
    }
    await remember(card)
    if (reason === 'account') {
      fixture.record!.accountHome = { variable: 'CODEX_HOME', path: '/fixture/other' }
    }
    if (reason === 'workspace') {
      fixture.record!.location.workspaceId = 'other-workspace'
    }
    if (reason === 'fence') {
      fixture.record!.providerSwitchedAtFence = 7
    }
    if (reason === 'typist') {
      card = { ...card, body: { ...card.body, typedBy: { by: 'host' } } }
    }
    if (reason === 'mode') {
      fixture.record!.permissionMode = 'full-access'
    }
    if (reason === 'revoke') {
      fixture.pairedOwner = undefined
    }
    if (reason === 'secure store') {
      _resetSecretStoreForTests()
    }
    await admit(card)
    expect(fixture.admitted).not.toHaveBeenCalled()
  }
)

it.each([false, true])(
  'a true switch requires the release gate and exact host-staged destination, gate=%s',
  async (released) => {
    fixture.released = released
    const card = queued({ agent: 'claude', permissionMode: 'ask' })
    await remember(card)
    const accountHome = { variable: 'CLAUDE_CONFIG_DIR', path: '/fixture/claude' } as const
    const pending = {
      provider: 'claude',
      accountHome,
      fromProvider: 'codex',
      forSubmission: 'submission',
      requestedAt: 42
    } as const
    fixture.record!.pendingProviderSwitch = pending
    await admit(card)
    expect(fixture.admitted).not.toHaveBeenCalled()
    await bindOrdinaryOwnerQueuedDestination(fixture.record!, 'epoch', dispatch(card), pending)
    fixture.record = {
      ...fixture.record!,
      provider: 'claude',
      accountHome,
      providerSwitchedAtFence: 4,
      pendingProviderSwitch: undefined
    }
    await admit(card)
    expect(fixture.admitted).toHaveBeenCalledTimes(released ? 1 : 0)
  }
)

it.each([
  'original',
  'different mail',
  'different text',
  'recovery',
  'human',
  'revoked',
  'changed epoch',
  'provider pick'
])('binds live delegated mail only to an unchanged agent card (%s)', async (scenario) => {
  const card = queued()
  card.unattended = true
  delete card.body.typedBy
  card.body.from = {
    kind: 'agent',
    senders: [],
    orchestration: {
      message: 'mail-notice',
      mailbox: 'home',
      dispatchId: null,
      messages: [{ messageId: 'original', runId: 'run', from: 'source' }]
    }
  }
  let live = true
  await rememberOrdinaryOwnerQueueCard(
    'session',
    card.messageId,
    'epoch',
    card.fingerprint,
    { current: () => live, mailSource: ownerMailBinding('session', card.body) },
    undefined,
    'ask'
  )
  expect(await readLocalOwnerQueueFact('session', card.messageId)).toBeUndefined()
  if (scenario === 'different mail') {
    card.body.from = { ...card.body.from, orchestration: null }
  }
  if (scenario === 'different text') {
    card.body.blocks = [{ type: 'text', text: 'other' }]
  }
  if (scenario === 'recovery') {
    card.recovers = 'prior'
  }
  if (scenario === 'human') {
    card.unattended = false
  }
  if (scenario === 'revoked') {
    live = false
  }
  if (scenario === 'provider pick') {
    card.targetSelection = { agent: 'codex', permissionMode: 'full-access' }
  }
  await admitOrdinaryOwnerQueueCard(
    'session',
    scenario === 'changed epoch' ? 'other' : 'epoch',
    dispatch(card),
    'submission'
  )
  const expected = scenario === 'original' ? 1 : 0
  expect(fixture.admitted).toHaveBeenCalledTimes(expected)
  await admit(card)
  expect(fixture.admitted).toHaveBeenCalledTimes(expected)
})

it('preserves the live desktop card on Send now without relying on persistent storage', async () => {
  _resetSecretStoreForTests()
  const card = queued()
  await remember(card)
  expect(await readLocalOwnerQueueFact('session', 'card')).toBeUndefined()
  const valid = (row: QueuedMessageRow) => canRefreshOrdinaryOwnerQueueCard('session', 'epoch', row)
  expect(await valid(card)).toBe(true)
  expect(await valid({ ...card, fingerprint: 'edited' })).toBe(false)
  expect(await valid({ ...card, unattended: true })).toBe(false)
  expect(await valid({ ...card, targetSelection: { agent: 'codex' } })).toBe(false)
  expect(await valid({ ...card, body: { ...card.body, queuedPermissionCeiling: undefined } })).toBe(
    false
  )
  expect(await canRefreshOrdinaryOwnerQueueCard('session', 'other', card)).toBe(false)
  fixture.eligible = false
  expect(await valid(card)).toBe(false)
  fixture.eligible = true
  await admit(card)
  expect(fixture.admitted).toHaveBeenCalledTimes(1)
  expect(await valid(card)).toBe(false)
})
