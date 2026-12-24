import { cn } from '@/lib/class-names'
import {
  kpUiSourceText,
  type KpUiElementNode
} from '../../../../../shared/kp-ui/document/kp-ui-document'
import { readKpUiNumber, readKpUiText } from '../../../../../shared/kp-ui/document/kp-ui-props'
import { KP_UI_DIFF_FROM } from '../../../../../shared/kp-ui/document/kp-ui-catalog'
import { readKpUiDiff, tintKpUiCode } from '../../../../../shared/kp-ui/figures/kp-ui-diff'
import { useKpUiBlockScope } from './kp-ui-block-context'

const INKS = {
  comment: 'text-chat-foreground-faint',
  string: 'text-(--kp-syn-string)',
  keyword: 'text-(--kp-syn-keyword)',
  number: 'text-(--kp-syn-number)',
  call: 'text-(--kp-syn-call)',
  plain: undefined
}

function CodeText({ text }: { text: string }): React.JSX.Element {
  return (
    <span>
      {tintKpUiCode(text).map((piece, index) => (
        <span key={index} className={INKS[piece.kind]}>
          {piece.text}
        </span>
      ))}
    </span>
  )
}

/** A change to a file, with what reviewers say about a line right under it. */
export function KpUiDiff({ node }: { node: KpUiElementNode }): React.JSX.Element {
  const { scope, words } = useKpUiBlockScope()
  const file = readKpUiText(node, 'file', scope, words)
  const lines = readKpUiDiff(
    kpUiSourceText(node),
    readKpUiNumber(node, 'from', KP_UI_DIFF_FROM, scope)
  )
  return (
    <div
      data-kp-ui="Diff"
      dir="ltr"
      className="@container min-w-0 overflow-hidden rounded-xl bg-chat-code-surface py-2"
    >
      {file ? (
        <div className="truncate px-4 pb-1.5 text-xs text-chat-foreground-faint">{file}</div>
      ) : null}
      <div className="scrollbar-sleek overflow-x-auto font-mono text-chat-code text-chat-code-foreground">
        <div className="w-max min-w-full">
          {lines.map((line, index) =>
            line.kind === 'note' ? (
              <div
                // oxlint-disable-next-line react-doctor/no-array-index-as-key -- a line of text has only its position.
                key={index}
                data-kp-ui-note
                className="sticky left-0 my-2 w-[100cqw] pr-3.5 pl-14 font-sans text-sm leading-normal"
              >
                <div className="rounded-lg bg-(--kp-node) px-3 py-2 whitespace-pre-line text-chat-foreground [overflow-wrap:anywhere]">
                  {line.who ? (
                    <span className="mr-2 font-semibold text-chat-foreground-strong">
                      {line.who}
                    </span>
                  ) : null}
                  {line.text}
                </div>
              </div>
            ) : (
              <div
                // oxlint-disable-next-line react-doctor/no-array-index-as-key -- a line of text has only its position.
                key={index}
                className={cn(
                  'flex min-h-[1lh] pr-4 whitespace-pre',
                  line.kind === 'added' && 'bg-chat-diff-added/10',
                  line.kind === 'removed' && 'bg-chat-diff-removed/10'
                )}
              >
                <span
                  aria-hidden
                  className="w-10 shrink-0 pr-2.5 text-right text-chat-foreground-faint/70 select-none"
                >
                  {line.number}
                </span>
                <span
                  className={cn(
                    'w-4 shrink-0',
                    line.kind === 'added' && 'text-chat-diff-added',
                    line.kind === 'removed' && 'text-chat-diff-removed'
                  )}
                >
                  {line.kind === 'added' ? '+' : line.kind === 'removed' ? '-' : ' '}
                </span>
                {line.kind === 'gap' ? (
                  <span className="text-chat-foreground-faint">{line.text}</span>
                ) : (
                  <CodeText text={line.text} />
                )}
              </div>
            )
          )}
        </div>
      </div>
    </div>
  )
}
