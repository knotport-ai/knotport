import type { ReactNode } from 'react'
import { kpUiPlainMath, type KpUiMathPiece } from '../../../../../shared/kp-ui/document/kp-ui-math'
import {
  isKpUiElement,
  kpUiChildren,
  type KpUiElementNode
} from '../../../../../shared/kp-ui/document/kp-ui-document'
import { parseKpUiInlineText } from '../../../../../shared/kp-ui/document/kp-ui-inline-text'
import { printKpUiTextPart } from '../../../../../shared/kp-ui/expression/kp-ui-text-parts'
import { useKpUiBlockScope } from './kp-ui-block-context'

function MathPiece({ piece }: { piece: KpUiMathPiece }): ReactNode {
  switch (piece.kind) {
    case 'letter':
      return <i className="pr-px">{piece.text}</i>
    case 'sub':
      return <sub className="text-2xs leading-none">{piece.text}</sub>
    case 'sup':
      return <sup className="text-2xs leading-none">{piece.text}</sup>
    case 'text':
      return piece.text
  }
}

function MathText({ text }: { text: string }): React.JSX.Element {
  return (
    <>
      {kpUiPlainMath(text).map((piece, index) => (
        // oxlint-disable-next-line react-doctor/no-array-index-as-key -- a piece of text has only its position.
        <MathPiece key={index} piece={piece} />
      ))}
    </>
  )
}

/** Plain symbols set as mathematics; what is written in bold is the result, in the accent. */
export function KpUiFormula({ node }: { node: KpUiElementNode }): React.JSX.Element {
  const { scope, words } = useKpUiBlockScope()
  const pieces = kpUiChildren(node).flatMap((child) =>
    isKpUiElement(child) ? [] : parseKpUiInlineText(child.s ?? [child.x], 'bold')
  )
  const print = (part: (typeof pieces)[number]): string =>
    typeof part === 'string' || '$' in part
      ? printKpUiTextPart(part, scope, words)
      : part.c.map(print).join('')
  return (
    <div
      data-kp-ui="Formula"
      data-kp-ui-formula
      className="min-w-0 text-base leading-7 tabular-nums text-chat-foreground-strong [overflow-wrap:anywhere]"
    >
      {pieces.map((piece, index) =>
        typeof piece === 'object' && 'mark' in piece ? (
          // oxlint-disable-next-line react-doctor/no-array-index-as-key -- a piece of text has only its position.
          <b key={index} className="font-semibold text-theme-accent-ink">
            <MathText text={print(piece)} />
          </b>
        ) : typeof piece === 'object' && '$' in piece ? (
          print(piece)
        ) : (
          // oxlint-disable-next-line react-doctor/no-array-index-as-key -- a piece of text has only its position.
          <MathText key={index} text={print(piece)} />
        )
      )}
    </div>
  )
}
