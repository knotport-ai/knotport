import { useMemo } from 'react'
import { createDocumentCommentMarkdownComponents } from '@/components/comment-markdown/comment-markdown-element-renderers'
import type { KpUiCell } from '../../../../../shared/kp-ui/document/kp-ui-document'
import {
  parseKpUiInlineText,
  type KpUiInline
} from '../../../../../shared/kp-ui/document/kp-ui-inline-text'
import {
  printKpUiTextPart,
  type KpUiTextPart
} from '../../../../../shared/kp-ui/expression/kp-ui-text-parts'
import { useNativeChatLinkClick } from '../links/actions/native-chat-link-click-context'
import { useKpUiBlockScope } from './kp-ui-block-context'

const MARKS = {
  strong: 'font-semibold text-chat-foreground-strong',
  em: 'italic',
  strike: 'line-through',
  code: 'rounded-[5px] bg-foreground/8 px-1 py-px font-mono text-chat-code'
}

/** Opens the way every link of the chat does. */
function KpUiLink({ href, children }: { href: string; children: React.ReactNode }) {
  const onLinkClick = useNativeChatLinkClick()
  const Anchor = useMemo(
    () => createDocumentCommentMarkdownComponents(onLinkClick, undefined, false).a,
    [onLinkClick]
  )
  return typeof Anchor === 'function' ? <Anchor href={href}>{children}</Anchor> : <>{children}</>
}

/** A value may stress its own words, and nothing else: it can never bring a link. */
function ValueText({ text }: { text: string }): React.JSX.Element {
  if (!text.includes('**')) {
    return <>{text}</>
  }
  return (
    <>
      {text.split(/\*\*(?=\S)([^*\n]+)\*\*/).map((piece, index) =>
        index % 2 === 1 ? (
          // oxlint-disable-next-line react-doctor/no-array-index-as-key -- a piece of text has only its position.
          <span key={index} className={MARKS.strong}>
            {piece}
          </span>
        ) : (
          piece
        )
      )}
    </>
  )
}

function KpUiInlinePiece({ piece }: { piece: KpUiInline }): React.JSX.Element {
  const { scope, words } = useKpUiBlockScope()
  if (typeof piece === 'string') {
    return <>{piece}</>
  }
  if ('$' in piece) {
    return <ValueText text={printKpUiTextPart(piece, scope, words)} />
  }
  const inside = <KpUiInlinePieces pieces={piece.c} />
  return 'href' in piece ? (
    <KpUiLink href={piece.href}>{inside}</KpUiLink>
  ) : (
    <span data-kp-ui-mark={piece.mark} className={MARKS[piece.mark]}>
      {inside}
    </span>
  )
}

function KpUiInlinePieces({ pieces }: { pieces: readonly KpUiInline[] }): React.JSX.Element {
  return (
    <>
      {pieces.map((piece, index) => (
        // oxlint-disable-next-line react-doctor/no-array-index-as-key -- text pieces have only their position, and hold no state.
        <KpUiInlinePiece key={index} piece={piece} />
      ))}
    </>
  )
}

export function KpUiInlineText({ parts }: { parts: readonly KpUiTextPart[] }): React.JSX.Element {
  const pieces = useMemo(() => parseKpUiInlineText(parts), [parts])
  return <KpUiInlinePieces pieces={pieces} />
}

export function KpUiCellText({ cell }: { cell: KpUiCell }): React.JSX.Element {
  return <KpUiInlineText parts={typeof cell === 'string' ? [cell] : cell} />
}
