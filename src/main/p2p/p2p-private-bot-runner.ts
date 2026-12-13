import type { Bot } from '../../shared/bot-types'
import type { P2pEndpointId } from '../../shared/p2p/p2p-endpoint'
import type { P2pMessageMention } from '../../shared/p2p/p2p-wire'
import type { P2pPrivateBotRunnerDeps } from './p2p-private-bot-gate'
import { runPrivateBotTurn, type PrivateBotTurn } from './p2p-private-bot-turn'

export type { P2pPrivateBotRunnerDeps } from './p2p-private-bot-gate'

export class P2pPrivateBotRunner {
  private readonly activeControllers = new Map<string, AbortController>()
  private readonly scopedRequests = new Set<string>()
  private readonly unsubs: (() => void)[]
  private disposed = false

  constructor(private readonly deps: P2pPrivateBotRunnerDeps) {
    this.unsubs = [
      deps.service.onOutgoingMessage(({ peerEndpointId, message }) => {
        if (message.senderKind === 'bot' || !message.mentions?.length) {
          return
        }
        this.handleMentionedMessage({
          peerEndpointId,
          triggerMessageId: message.messageId,
          triggerBody: message.body,
          threadId: message.threadId ?? undefined,
          mentions: message.mentions,
          isOwnerRequest: true
        })
      }),
      deps.service.onPayload(({ peerEndpointId, payload }) => {
        if (
          payload.type !== 'p2p.chat.message' ||
          payload.senderKind === 'bot' ||
          !payload.mentions?.length
        ) {
          return
        }
        this.handleMentionedMessage({
          peerEndpointId,
          triggerMessageId: payload.messageId,
          triggerBody: payload.body,
          threadId: payload.threadId ?? undefined,
          mentions: payload.mentions,
          isOwnerRequest: false
        })
      })
    ]
  }

  dispose(): void {
    this.disposed = true
    for (const unsub of this.unsubs) {
      unsub()
    }
    for (const controller of this.activeControllers.values()) {
      controller.abort()
    }
    this.activeControllers.clear()
  }

  private findLocalBot(botId: string): Bot | undefined {
    return this.deps
      .listBots()
      .find((bot) => bot.id === botId && (!bot.hostId || bot.hostId === 'local'))
  }

  private isPeerPermitted(peerEndpointId: P2pEndpointId, botId: string): boolean {
    const stored = this.deps.service.getPrivateBotPermission(peerEndpointId, botId)
    if (stored) {
      return stored.mentionableBy === 'members'
    }
    return this.deps.isPeerAllowedBot?.(peerEndpointId, botId) ?? false
  }

  queueScopedBotRun(input: {
    peerEndpointId: P2pEndpointId
    botId: string
    operationId: string
    prompt: string
    reauthorize: () => Promise<boolean>
    subscribeGrantChanges: (listener: () => void) => () => void
  }): boolean {
    const bot = this.findLocalBot(input.botId)
    if (this.disposed || !bot || bot.paused) {
      return false
    }
    const key = JSON.stringify([input.peerEndpointId, input.operationId])
    if (!this.scopedRequests.has(key)) {
      const expiry = setTimeout(() => this.scopedRequests.delete(key), 60 * 60_000)
      expiry.unref()
      this.scopedRequests.add(key)
      void this.runPrivateBotTurn({
        peerEndpointId: input.peerEndpointId,
        bot,
        triggerMessageId: input.operationId,
        triggerBody: input.prompt,
        isOwnerRequest: false,
        reauthorize: input.reauthorize,
        subscribeGrantChanges: input.subscribeGrantChanges
      })
    }
    return true
  }

  private handleMentionedMessage(args: {
    peerEndpointId: P2pEndpointId
    triggerMessageId: string
    triggerBody: string
    threadId?: string
    mentions: readonly P2pMessageMention[]
    isOwnerRequest: boolean
  }): void {
    if (this.disposed) {
      return
    }
    const seenBotIds = new Set<string>()
    for (const mention of args.mentions) {
      if (mention.kind !== 'bot' || !mention.botId || seenBotIds.has(mention.botId)) {
        continue
      }
      seenBotIds.add(mention.botId)
      const bot = this.findLocalBot(mention.botId)
      if (!bot) {
        continue
      }
      if (!args.isOwnerRequest && !this.isPeerPermitted(args.peerEndpointId, bot.id)) {
        continue
      }
      void this.runPrivateBotTurn({
        peerEndpointId: args.peerEndpointId,
        bot,
        triggerMessageId: args.triggerMessageId,
        triggerBody: args.triggerBody,
        threadId: args.threadId,
        isOwnerRequest: args.isOwnerRequest
      })
    }
  }

  private runPrivateBotTurn(args: PrivateBotTurn): Promise<void> {
    return runPrivateBotTurn(this.deps, this.activeControllers, () => this.disposed, args)
  }
}
