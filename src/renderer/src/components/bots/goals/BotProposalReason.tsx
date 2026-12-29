// Why a proposal is made, in its bot's words. A web address in it reads as a short link in the
// sentence, so a wrapped line still starts at the text's own edge.
import {
  handleMarkdownAnchorAuxClick,
  handleMarkdownAnchorClick,
  type CommentMarkdownLinkClickHandler
} from '@/components/comment-markdown/comment-markdown-anchor-handlers'
import { useTranslate } from '@/i18n/use-translate'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../../shared/bot-types'
import { PROSE_HTTP_URL_SOURCE } from '../../../../../shared/text/prose-url-boundary'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { proposalLinkLabel } from './bot-goal-copy'

const LINK = new RegExp(PROSE_HTTP_URL_SOURCE, 'iu')
const LINKS = new RegExp(PROSE_HTTP_URL_SOURCE, 'giu')

/** The address in what looked like one, or null when no browser could open it. */
function addressIn(match: string): string | null {
  let address = match
  while (address.endsWith(';')) {
    // Read again without it, so a mark the `;` followed ends the address as it would alone.
    address = LINK.exec(address.replace(/;+$/, ''))?.[0] ?? ''
  }
  try {
    const { protocol, hostname } = new URL(address)
    return /^https?:$/.test(protocol) && hostname !== '' ? address : null
  } catch {
    return null
  }
}

type ReasonPiece = { at: number; text: string; link: boolean }

/** Its words and links in order, each with where it starts. */
function reasonPieces(reason: string): ReasonPiece[] {
  const pieces: ReasonPiece[] = []
  let end = 0
  for (const { 0: match, index } of reason.matchAll(LINKS)) {
    const address = addressIn(match)
    if (address) {
      pieces.push({ at: end, text: reason.slice(end, index), link: false })
      pieces.push({ at: index, text: address, link: true })
      end = index + address.length
    }
  }
  return [...pieces, { at: end, text: reason.slice(end), link: false }]
}

export function BotProposalReason({
  bot,
  text,
  quiet
}: {
  bot: Bot
  text: string
  /** Nothing to decide here, so its links stay as quiet as the rest of it. */
  quiet: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const open: CommentMarkdownLinkClickHandler = (event, href) => {
    event.preventDefault()
    if (href) {
      openAppHttpLink(href, { worktreeId: folderWorkspaceKey(bot.folderWorkspaceId), event })
    }
  }
  return (
    <p className="text-xs leading-[max(18px,1.5em)] text-muted-foreground [overflow-wrap:anywhere]">
      {reasonPieces(text).map((piece) =>
        piece.link ? (
          <a
            key={piece.at}
            href={piece.text}
            title={piece.text}
            rel="noopener noreferrer"
            className={cn(
              'rounded-xs underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
              !quiet && 'text-foreground/80'
            )}
            onClick={(event) => handleMarkdownAnchorClick(event, piece.text, open)}
            onAuxClick={(event) => handleMarkdownAnchorAuxClick(event, piece.text, open)}
          >
            {proposalLinkLabel(piece.text, t)}
            {/* Held to the label, so the mark never starts a line of its own. */}
            <span aria-hidden>{'\u00a0↗'}</span>
          </a>
        ) : (
          piece.text
        )
      )}
    </p>
  )
}
