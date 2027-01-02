import {
  formatBotAccessRequestDeepLink,
  formatBotDeepLink,
  parseBotAccessRequestDeepLink,
  parseBotDeepLink,
  type BotAccessRequestDeepLink,
  type BotDeepLink,
  type ConnectorLinkDeepLink,
  type ConnectorLinkSource
} from '../../shared/bot-deep-link'
import {
  botShareIdFromArguments,
  skillShareIdFromArguments
} from '../../shared/skills/sharing/skill-share-link'
import { readInviteAddress } from '../../shared/invites/invite-link'
import { formatUcpAddress, parseUcpAddress } from '../../shared/ucp/ucp-address'
import { formatConnectorLinkDeepLink, parseConnectorLinkDeepLink } from './connector-link-deep-link'
import { PendingDeepLinkState } from './open-routing/skill-share-deep-link-state'

export type DeepLink =
  | { kind: 'invite'; invite: string }
  | { kind: 'skill-share'; shareId: string }
  | { kind: 'bot-share'; shareId: string }
  | { kind: 'bot'; link: BotDeepLink }
  | { kind: 'connector-link'; link: ConnectorLinkDeepLink }
  | { kind: 'access-request'; link: BotAccessRequestDeepLink }
  | { kind: 'ucp-resource'; uri: string }

function deepLinkOf(value: string): DeepLink | null {
  // First: an invite must never be read as the address of an account called `invite`.
  const invite = readInviteAddress(value)?.invite
  if (invite) {
    return { kind: 'invite', invite }
  }
  const accessRequest = parseBotAccessRequestDeepLink(value)
  if (accessRequest) {
    return { kind: 'access-request', link: accessRequest }
  }
  const bot = parseBotDeepLink(value)
  if (bot) {
    return { kind: 'bot', link: bot }
  }
  const connector = parseConnectorLinkDeepLink(value)
  if (connector) {
    return { kind: 'connector-link', link: connector }
  }
  const botShareId = botShareIdFromArguments([value])
  if (botShareId) {
    return { kind: 'bot-share', shareId: botShareId }
  }
  const shareId = skillShareIdFromArguments([value])
  if (shareId) {
    return { kind: 'skill-share', shareId }
  }
  if (value.trim().toLowerCase().startsWith('knotport://')) {
    const parsedUcp = parseUcpAddress(value)
    if (parsedUcp.ok) {
      return { kind: 'ucp-resource', uri: formatUcpAddress(parsedUcp.address).knotportUri }
    }
  }
  return null
}

/** Holds the latest link of each kind until the renderer pulls it. */
export class DeepLinkState {
  // Skill and bot shares keep the shared repeat-click and burst guard.
  private readonly skillShares: PendingDeepLinkState
  private readonly botShares: PendingDeepLinkState
  private pendingBotLink: BotDeepLink | null = null
  // The latest link of each service, so a GitHub link never replaces a Linear one.
  private readonly pendingConnectorLinks = new Map<ConnectorLinkSource, ConnectorLinkDeepLink>()
  private pendingAccessRequest: BotAccessRequestDeepLink | null = null
  private pendingUcpUri: string | null = null
  // Outlives a sign-out: people open an invite first and sign in, or switch accounts, to accept it.
  private pendingInvite: string | null = null

  // Startup can deliver links before the profile loads. Initial binding adopts those links.
  private account: string | null | undefined
  private generation = 0
  bindAccount(account: string | null): void {
    if (this.account != null && this.account !== account) {
      this.endSession()
    }
    this.account = account
  }
  endSession(): void {
    this.account = null
    this.generation++
    this.pendingBotLink = null
    this.pendingUcpUri = null
    this.discardConnectorLinks()
    this.skillShares.reset()
    this.botShares.reset()
  }
  constructor(now?: () => number) {
    this.skillShares = new PendingDeepLinkState(([shareId]) => shareId ?? null, now)
    this.botShares = new PendingDeepLinkState(([shareId]) => shareId ?? null, now)
  }

  /** Whether macOS `open-url` should claim this URL. */
  accepts(url: string): boolean {
    return deepLinkOf(url) !== null
  }

  /** True when argv held a link; a handoff can carry one of each kind. */
  capture(argv: readonly string[], publish?: (link: DeepLink) => void): boolean {
    const generation = this.generation
    const links = argv.flatMap((value) => deepLinkOf(value) ?? [])
    for (const link of links) {
      if (generation !== this.generation) {
        break
      }
      if (link.kind === 'skill-share') {
        this.skillShares.capture([link.shareId], () => publish?.(link))
        continue
      }
      if (link.kind === 'bot-share') {
        this.botShares.capture([link.shareId], () => publish?.(link))
        continue
      }
      if (link.kind === 'invite') {
        this.pendingInvite = link.invite
      } else if (link.kind === 'bot') {
        this.pendingBotLink = link.link
      } else if (link.kind === 'access-request') {
        this.pendingAccessRequest = link.link
      } else if (link.kind === 'ucp-resource') {
        this.pendingUcpUri = link.uri
      } else {
        this.pendingConnectorLinks.set(link.link.source, link.link)
      }
      publish?.(link)
    }
    return links.length > 0
  }

  consumeSkillShare(): string | null {
    return this.skillShares.consume()
  }

  consumeBotShare(): string | null {
    return this.botShares.consume()
  }

  consumeBotLink(): BotDeepLink | null {
    const link = this.pendingBotLink
    this.pendingBotLink = null
    return link
  }

  /** One pending service link, or null; pull again for another. */
  consumeConnectorLink(): ConnectorLinkDeepLink | null {
    const [link] = this.pendingConnectorLinks.values()
    if (!link) {
      return null
    }
    this.pendingConnectorLinks.delete(link.source)
    return link
  }

  consumeAccessRequest(): BotAccessRequestDeepLink | null {
    const link = this.pendingAccessRequest
    this.pendingAccessRequest = null
    return link
  }

  consumeUcpUri(): string | null {
    const uri = this.pendingUcpUri
    this.pendingUcpUri = null
    return uri
  }

  consumeInvite(): string | null {
    const invite = this.pendingInvite
    this.pendingInvite = null
    return invite
  }

  /** Bots off: links that act on the account's bots are dropped. */
  discardConnectorLinks(): void {
    this.pendingConnectorLinks.clear()
    this.pendingAccessRequest = null
    this.botShares.consume()
  }

  /** Pending links as launch arguments for another instance. */
  drainArguments(): string[] {
    const shareId = this.consumeSkillShare()
    const bot = this.consumeBotLink()
    const connectorLinks = [...this.pendingConnectorLinks.values()]
    this.pendingConnectorLinks.clear()
    const accessRequest = this.consumeAccessRequest()
    const botShareId = this.consumeBotShare()
    const ucpUri = this.consumeUcpUri()
    const invite = this.consumeInvite()
    return [
      ...(shareId ? [`knotport://skills/share/${shareId}`] : []),
      ...(bot ? [formatBotDeepLink(bot)] : []),
      ...connectorLinks.map(formatConnectorLinkDeepLink),
      ...(accessRequest ? [formatBotAccessRequestDeepLink(accessRequest)] : []),
      ...(botShareId ? [`knotport://bots/share/${botShareId}`] : []),
      ...(ucpUri ? [ucpUri] : []),
      ...(invite ? [invite] : [])
    ]
  }
}
