import { cn } from '@/lib/class-names'
import { EmptyState } from '@/components/ui/EmptyState'
import { useTranslate } from '@/i18n/use-translate'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import { readKpUiText } from '../../../../../shared/kp-ui/document/kp-ui-props'
import {
  readKpUiMatrix,
  type KpUiMatrixCell
} from '../../../../../shared/kp-ui/figures/kp-ui-matrix'
import { readStatus } from '../../../../../shared/kp-ui/figures/kp-ui-record-reading'
import { useKpUiBlockScope, useKpUiPick } from './kp-ui-block-context'
import { KpUiStatusMark } from './KpUiStatusMark'

const ALL = new Set(['', 'all', 'any'])

/** Things across, checks down. The picked column stands on one tint from top to bottom. */
export function KpUiMatrix({ node }: { node: KpUiElementNode }): React.JSX.Element {
  const t = useTranslate()
  const { scope, words, decision, arriving } = useKpUiBlockScope()
  const [picked, pick] = useKpUiPick(node)
  const { cols, rows } = readKpUiMatrix(node, scope)
  if (cols.length === 0) {
    const label = readKpUiText(node, 'label', scope, words)
    if (arriving) {
      return (
        <div
          data-kp-ui="Matrix"
          data-kp-ui-arriving=""
          className="flex min-w-0 flex-col gap-1.5 rounded-xl bg-foreground/4 p-3.5"
        >
          {label ? <div className="font-medium text-chat-foreground">{label}</div> : null}
          <div className="min-h-36" aria-hidden="true" />
        </div>
      )
    }
    return (
      <div
        data-kp-ui="Matrix"
        className="flex min-w-0 flex-col gap-1.5 rounded-xl bg-foreground/4 p-3.5"
      >
        {label ? <div className="font-medium text-chat-foreground">{label}</div> : null}
        <EmptyState
          size="row"
          kind="first-use"
          title={t('emptyState.kpUi.noDiagramData', 'No data for this diagram')}
          animate={false}
          className="-mx-3 min-h-8"
        />
      </div>
    )
  }
  const bound = node.p?.bind !== undefined
  const wanted = readKpUiText(node, 'focus', scope) ?? ''
  const focus = ALL.has(wanted) ? null : (readStatus(wanted) ?? wanted)
  const faded = ({ status, text }: KpUiMatrixCell): boolean =>
    focus !== null && status !== focus && text !== focus
  const isPicked = (id: string): boolean => bound && picked === id
  return (
    <div data-kp-ui="Matrix" className="scrollbar-sleek min-w-0 overflow-x-auto">
      <table
        aria-label={readKpUiText(node, 'label', scope, words) ?? undefined}
        className="w-full min-w-md table-fixed border-separate border-spacing-0"
      >
        <thead>
          <tr>
            <td className="w-[18%] min-w-24" />
            {cols.map((col) => (
              <th
                key={col.id}
                scope="col"
                className={cn(
                  'rounded-t-xl p-0 font-normal transition-colors duration-300',
                  isPicked(col.id) && 'bg-(--kp-wash)'
                )}
              >
                <button
                  type="button"
                  data-kp-ui-col={col.id}
                  aria-pressed={bound ? isPicked(col.id) : undefined}
                  disabled={!bound || decision !== null}
                  onClick={() => pick(col.id)}
                  className="w-full rounded-xl px-1 pt-2.5 pb-1.5 text-center enabled:cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="block truncate text-xs font-semibold text-chat-foreground-strong">
                    {col.label}
                  </span>
                  {col.sub ? (
                    <span className="block truncate text-2xs tabular-nums text-chat-foreground-faint">
                      {col.sub}
                    </span>
                  ) : null}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            // oxlint-disable-next-line react-doctor/no-array-index-as-key -- two rows may carry the same label; they hold no state.
            <tr key={index}>
              <th
                scope="row"
                className="py-1 pr-2 text-left text-xs font-normal [overflow-wrap:anywhere]"
              >
                {row.label}
              </th>
              {cols.map((col, at) => {
                const cell = row.cells[at] ?? { status: 'na' as const, text: '' }
                return (
                  <td
                    key={col.id}
                    className={cn(
                      'h-9 px-1 text-center transition-colors duration-300',
                      isPicked(col.id) && 'bg-(--kp-wash)',
                      isPicked(col.id) && index === rows.length - 1 && 'rounded-b-xl'
                    )}
                  >
                    <span
                      className={cn(
                        'inline-flex align-middle transition-opacity duration-300',
                        faded(cell) && 'opacity-15'
                      )}
                    >
                      {cell.status ? (
                        <KpUiStatusMark status={cell.status} />
                      ) : (
                        <span className="text-2xs">{cell.text}</span>
                      )}
                    </span>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
