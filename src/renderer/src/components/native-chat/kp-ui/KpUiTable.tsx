import { useTranslate } from '@/i18n/use-translate'
import { EmptyState } from '@/components/ui/EmptyState'
import { cn } from '@/lib/class-names'
import {
  isKpUiHighlighted,
  printKpUiCell,
  readKpUiRows
} from '../../../../../shared/kp-ui/document/kp-ui-data-series'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import { readKpUiFlag, readKpUiText } from '../../../../../shared/kp-ui/document/kp-ui-props'
import { useKpUiBlockScope } from './kp-ui-block-context'
import { KpUiCellText } from './KpUiInlineText'

const ALIGNS = { left: 'text-left', center: 'text-center', right: 'text-right tabular-nums' }

export function KpUiTable({ node }: { node: KpUiElementNode }): React.JSX.Element | null {
  const t = useTranslate()
  const { scope, words, arriving } = useKpUiBlockScope()
  const { columns, titled, rows } = readKpUiRows(node, scope, words)
  if (columns.length === 0) {
    return null
  }
  const filter = (readKpUiText(node, 'filter', scope) ?? '').trim().toLowerCase()
  const highlight = readKpUiText(node, 'highlight', scope)
  const shown = rows
    .map((cells, index) => ({
      index,
      cells,
      texts: cells.map((cell) => printKpUiCell(cell, scope, words))
    }))
    .filter(({ texts }) => !filter || texts.some((text) => text.toLowerCase().includes(filter)))
  const cellClass = readKpUiFlag(node, 'dense', scope) ? 'px-3 py-1' : 'px-3 py-1.5'
  return (
    <div data-kp-ui="Table" className="scrollbar-sleek min-w-0 overflow-x-auto">
      <table className="w-full border-separate border-spacing-0">
        {titled ? (
          <thead>
            <tr>
              {columns.map(({ title, align }, index) => (
                <th
                  key={index}
                  scope="col"
                  className={cn(
                    'text-2xs font-medium whitespace-nowrap text-chat-foreground-faint',
                    cellClass,
                    ALIGNS[align]
                  )}
                >
                  <KpUiCellText cell={title} />
                </th>
              ))}
            </tr>
          </thead>
        ) : null}
        <tbody>
          {!arriving && rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="p-0">
                <EmptyState
                  size="row"
                  kind="first-use"
                  title={t('emptyState.kpUi.noRows', 'No rows')}
                  animate={false}
                />
              </td>
            </tr>
          ) : null}
          {shown.map(({ index, cells, texts }, position) => {
            const highlighted = texts.some((text) => isKpUiHighlighted(text, highlight))
            return (
              <tr
                key={index}
                data-highlighted={highlighted || undefined}
                className={cn(
                  highlighted
                    ? 'bg-theme-accent/14 text-theme-accent-ink'
                    : position % 2 === 0 && 'bg-foreground/4'
                )}
              >
                {columns.map(({ align }, column) => (
                  <td
                    key={column}
                    className={cn(
                      'align-top text-xs first:rounded-l-lg last:rounded-r-lg',
                      cellClass,
                      ALIGNS[align]
                    )}
                  >
                    <KpUiCellText cell={cells[column] ?? ''} />
                  </td>
                ))}
              </tr>
            )
          })}
        </tbody>
      </table>
      {!arriving && rows.length > 0 && shown.length === 0 && filter ? (
        <p className="px-3 py-1.5 text-xs text-chat-foreground-faint">
          {t('components.native-chat.visualBlock.noMatchingRows', 'No matching rows')}
        </p>
      ) : null}
    </div>
  )
}
