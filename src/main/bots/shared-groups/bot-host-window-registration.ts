import {
  parseBotHostEnrolledSync,
  parseBotHostWindowAttachment,
  parseBotHostWindowConfirmation,
  type BotHostChallenge
} from '../../../shared/conversations/bot-host-wire'
import type { BotId } from '../../../shared/conversations/chat-view'
import type { AccountId } from '../../../shared/conversations/people'
import type { SyncAuth } from '../../people/people-sync-client'
import type { BotHostRoutes, HostSigner } from './bot-host-registration'

type WindowRepresentation = Readonly<{
  accountId: AccountId
  deviceId: string
  appSignInId: string
  hostKeyId: string
  epoch?: string
}>

export type WindowRepresentationChange = 'attach' | 'detach'

export class BotWindowRepresentationChangedError extends Error {
  constructor() {
    super('The Bot window challenge no longer matches its sign-in')
  }
}

export class SignedBotHostWindow {
  constructor(
    protected readonly routes: BotHostRoutes,
    protected readonly signer: () => HostSigner,
    protected readonly now: () => number
  ) {}

  async changeWindowRepresentation(
    auth: SyncAuth,
    expected: WindowRepresentation,
    operation: WindowRepresentationChange,
    isCurrent: () => boolean
  ): Promise<string | undefined> {
    const { raw } = await this.sendForWindow(auth, expected, '{}', isCurrent, operation)
    if (operation === 'detach') {
      return
    }
    const reply = parseBotHostWindowAttachment(raw)
    if (reply.device_id !== expected.deviceId) {
      throw new Error('The Bot window attachment does not match its sign-in')
    }
    return reply.representation_epoch
  }

  async confirmWindowRepresentation(
    auth: SyncAuth,
    expected: WindowRepresentation,
    isCurrent: () => boolean
  ) {
    const { raw, challenge } = await this.sendForWindow(
      auth,
      expected,
      '{"confirm_representation":true}',
      isCurrent
    )
    const reply = parseBotHostWindowConfirmation(raw)
    if (
      reply.account_id !== expected.accountId ||
      reply.device_id !== expected.deviceId ||
      reply.app_sign_in_id !== expected.appSignInId ||
      reply.host_key_id !== expected.hostKeyId ||
      reply.representation_epoch !== challenge.representation_epoch
    ) {
      throw new Error('The Bot window confirmation does not match its sign-in')
    }
    return { epoch: reply.representation_epoch, expiresAt: Date.parse(reply.expires_at) }
  }

  async renewWindowRoute(
    auth: SyncAuth,
    expected: WindowRepresentation & { epoch: string },
    route: { botId: BotId; enrollmentId: string },
    isCurrent: () => boolean,
    signal?: AbortSignal
  ): Promise<void> {
    const { raw } = await this.sendForWindow(
      auth,
      expected,
      JSON.stringify({
        bot_id: route.botId,
        enrollment_id: route.enrollmentId,
        retire: false
      }),
      isCurrent,
      'sync_enrolled',
      signal
    )
    const reply = parseBotHostEnrolledSync(raw)
    if (
      reply.bot_id !== route.botId ||
      reply.enrollment_id !== route.enrollmentId ||
      reply.retired
    ) {
      throw new Error('The Bot route does not match its original enrollment')
    }
  }

  private async sendForWindow(
    auth: SyncAuth,
    expected: WindowRepresentation,
    payload: string,
    isCurrent: () => boolean,
    operation: WindowRepresentationChange | 'sync_enrolled' = 'sync_enrolled',
    signal?: AbortSignal
  ) {
    const signer = this.signer()
    if (!isCurrent() || signer.canonicalBotHostKeyId() !== expected.hostKeyId) {
      throw new Error('The original Bot window authorization is unavailable')
    }
    signal?.throwIfAborted()
    const challenge = await this.routes.requestBotHostChallenge(
      auth,
      { operation, host_key_id: expected.hostKeyId },
      signal
    )
    signal?.throwIfAborted()
    if (
      !isCurrent() ||
      !this.matchesChallenge(challenge, auth, expected.accountId, expected.hostKeyId) ||
      challenge.device_id !== expected.deviceId
    ) {
      throw new Error('The Bot window challenge no longer matches its sign-in')
    }
    if (
      (operation !== 'attach' && challenge.representation_epoch === '0') ||
      (expected.epoch !== undefined && challenge.representation_epoch !== expected.epoch)
    ) {
      throw new BotWindowRepresentationChangedError()
    }
    const envelope = signer.signBotHostOperation(operation, challenge, payload, {
      canonicalOnly: true
    })
    const raw = await this.routes.applyBotHostOperation(auth, operation, envelope, signal)
    signal?.throwIfAborted()
    if (!isCurrent()) {
      throw new Error('The Bot window sign-in changed during confirmation')
    }
    return { raw, challenge }
  }

  protected matchesChallenge(
    challenge: BotHostChallenge,
    auth: SyncAuth,
    accountId: AccountId,
    hostKeyId: string
  ): boolean {
    return (
      challenge.audience === new URL(auth.baseUrl).origin &&
      challenge.account_id === accountId &&
      challenge.host_key_id === hostKeyId &&
      Date.parse(challenge.expires_at) > this.now()
    )
  }
}
