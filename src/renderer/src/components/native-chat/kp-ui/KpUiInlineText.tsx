import { useMemo } from 'react'
import { createDocumentCommentMarkdownComponents } from '@/components/comment-markdown/comment-markdown-element-renderers'
import {
  isKpUiCellElement,
  type KpUiCell,
  type KpUiCellElement
} from '../../../../../shared/kp-ui/document/kp-ui-document'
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
import { KpUiMeter } from './KpUiMeter'
import { KpUiBadge } from './KpUiText'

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
          <span key={index} data-kp-ui-mark="strong" className={MARKS.strong}>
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

/** A Badge or a Meter among a table cell's words, drawn as the tag itself would be. */
function KpUiCellElementView({ id, part }: { id: string; part: KpUiCellElement }) {
  const props = part.p ? { p: part.p } : {}
  if (part.el === 'Meter') {
    return (
      <span className="inline-block w-20 max-w-full align-middle">
        <KpUiMeter node={{ id, t: 'Meter', ...props }} />
      </span>
    )
  }
  return (
    <KpUiBadge node={{ id, t: 'Badge', ...props }}>
      <KpUiInlineText parts={part.s ?? []} />
    </KpUiBadge>
  )
}

export function KpUiCellText({ cell }: { cell: KpUiCell }): React.JSX.Element {
  if (typeof cell === 'string') {
    return <KpUiInlineText parts={[cell]} />
  }
  const words = cell.filter((part): part is KpUiTextPart => !isKpUiCellElement(part))
  if (words.length === cell.length) {
    return <KpUiInlineText parts={words} />
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-1">
      {cell.map((part, index) =>
        isKpUiCellElement(part) ? (
          // oxlint-disable-next-line react-doctor/no-array-index-as-key -- a cell's parts have only their position.
          <KpUiCellElementView key={index} id={`cell${index}`} part={part} />
        ) : (
          // oxlint-disable-next-line react-doctor/no-array-index-as-key -- a cell's parts have only their position.
          <KpUiInlineText key={index} parts={[part]} />
        )
      )}
    </span>
  )
}
