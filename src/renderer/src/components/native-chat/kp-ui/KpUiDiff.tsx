import { cn } from '@/lib/class-names'
import {
  kpUiSourceText,
  type KpUiElementNode
} from '../../../../../shared/kp-ui/document/kp-ui-document'
import { readKpUiText } from '../../../../../shared/kp-ui/document/kp-ui-props'
import { useKpUiBlockScope } from './kp-ui-block-context'

function lineInk(line: string): string | false {
  if (line.startsWith('+')) {
    return 'bg-chat-diff-added/10 text-chat-diff-added'
  }
  if (line.startsWith('-')) {
    return 'bg-chat-diff-removed/10 text-chat-diff-removed'
  }
  return line.startsWith('@@') && 'text-chat-foreground-faint'
}

export function KpUiDiff({ node }: { node: KpUiElementNode }): React.JSX.Element {
  const { scope, words } = useKpUiBlockScope()
  const file = readKpUiText(node, 'file', scope, words)
  const lines = kpUiSourceText(node)
    .replace(/^\n+|\s+$/g, '')
    .split('\n')
  return (
    <div
      data-kp-ui="Diff"
      dir="ltr"
      className="min-w-0 overflow-hidden rounded-lg bg-chat-code-surface py-2"
    >
      {file ? (
        <div className="truncate px-3.5 pb-1.5 text-xs text-chat-foreground-faint">{file}</div>
      ) : null}
      <div className="scrollbar-sleek overflow-x-auto font-mono text-chat-code text-chat-code-foreground">
        <div className="w-max min-w-full">
          {lines.map((line, index) => (
            // oxlint-disable-next-line react-doctor/no-array-index-as-key -- a line of text has only its position.
            <div key={index} className={cn('min-h-[1lh] whitespace-pre px-3.5', lineInk(line))}>
              {line}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
