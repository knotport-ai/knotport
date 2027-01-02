import { NativeChatLinkPeek } from '../native-chat/links/previews/NativeChatLinkPeek'
import { defaultUrlTransform } from 'react-markdown'
import { routeNativeChatHref } from '../../../../shared/native-chat/file-access/native-chat-href-routing'
import { readInviteAddress } from '../../../../shared/invites/invite-link'
import { isPlainMailto } from '../../../../shared/shell/opening/plain-mailto'
import { openJoinInvite } from '../invites/invite-dialog-store'
import { invitesOffered } from '../invites/invites-offered'
import {
  handleMarkdownAnchorAuxClick,
  handleMarkdownAnchorClick,
  type CommentMarkdownLinkClickHandler
} from '../comment-markdown/comment-markdown-anchor-handlers'

// Keep plain messages literal except for inline links. Match the whole Markdown
// token even for rejected destinations so a URL in its label stays inert.
const LINK_START =
  /\[([^[\]\r\n]+)\]\(|(?<![\w@./+-])(?:https?:\/\/|www\.|mailto:|(?:javascript|data|file|vbscript):)/gi
const BARE_END =
  /[\s<>"'\x60\\\p{Cc}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Extended_Pictographic}\u3000-\u303f\uff00-\uffef\u2018-\u201f\u2026]/u

function destinationEnd(text: string, start: number, markdown: boolean): number {
  let parentheses = 0
  let brackets = 0
  let end = start
  for (const char of text.slice(start)) {
    if (markdown ? /[\s<>]/.test(char) : BARE_END.test(char)) {
      break
    }
    if (char === '(') {
      parentheses++
    }
    if (char === ')') {
      if (!parentheses) {
        break
      }
      parentheses--
    }
    if (char === '[') {
      brackets++
    }
    if (char === ']' && !markdown) {
      if (!brackets) {
        break
      }
      brackets--
    }
    end += char.length
  }
  if (!markdown) {
    while (end > start && /[.,!?:;]/.test(text[end - 1]!)) {
      end--
    }
  }
  return end
}

function safeHref(value: string): string | null {
  const www = /^www\./i.test(value)
  const route = routeNativeChatHref(defaultUrlTransform(www ? `https://${value}` : value))
  if (route.kind !== 'web') {
    return null
  }
  if (isPlainMailto(route.url)) {
    return route.url
  }
  if (!/^https?:\/\/[^/\\]/i.test(route.url)) {
    return null
  }
  try {
    const url = new URL(route.url)
    if (url.username || url.password || (www && !/^www\.[^.]+\..+/i.test(url.hostname))) {
      return null
    }
    return route.url
  } catch {
    return null
  }
}

const openPeopleLink: CommentMarkdownLinkClickHandler = (event, href) => {
  event.preventDefault()
  if (!href) {
    return
  }
  const invite = invitesOffered() ? readInviteAddress(href) : null
  if (invite) {
    openJoinInvite(invite.invite)
  } else {
    void window.api.shell.openUrl(href)
  }
}

export function renderPeopleLinks(text: string): React.ReactNode {
  const nodes: React.ReactNode[] = []
  let cursor = 0
  const starts = new RegExp(LINK_START)
  let match: RegExpExecArray | null
  while ((match = starts.exec(text))) {
    const label = match[1]
    const start = label ? starts.lastIndex : match.index
    const end = destinationEnd(text, start, !!label)
    if (label && text[end] !== ')') {
      starts.lastIndex = end
      continue
    }
    starts.lastIndex = label ? end + 1 : end
    const destination = text.slice(start, end)
    const href = safeHref(destination)
    if (!href) {
      continue
    }
    if (cursor < match.index) {
      nodes.push(text.slice(cursor, match.index))
    }
    nodes.push(
      <NativeChatLinkPeek key={match.index} href={href}>
        <a
          data-people-link=""
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="cursor-pointer text-(--chat-link) underline decoration-current/40 underline-offset-[0.25em] [overflow-wrap:anywhere] hover:decoration-current"
          onClick={(event) => handleMarkdownAnchorClick(event, href, openPeopleLink)}
          onAuxClick={(event) => handleMarkdownAnchorAuxClick(event, href, openPeopleLink)}
        >
          {label ?? destination}
        </a>
      </NativeChatLinkPeek>
    )
    cursor = starts.lastIndex
  }
  if (!nodes.length) {
    return text
  }
  if (cursor < text.length) {
    nodes.push(text.slice(cursor))
  }
  return nodes
}
