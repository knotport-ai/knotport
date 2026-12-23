import { formatSessionTime, formatTokens, formatUsageProjectLabel } from './usage-formatters'
import { useIntlLocale } from '../../i18n/use-translate'
import { StatsBlock } from './StatCard'
import { cn } from '@/lib/class-names'

type UsageRecentSession = {
  sessionId: string
  lastActiveAt: string
  projectLabel: string
  model: string | null
  inputTokens: number
  outputTokens: number
}

type UsageRecentSessionHeadings = readonly [
  lastActive: string,
  project: string,
  model: string,
  activity: string,
  input: string,
  output: string,
  trailing: string
]

// Time, project and model read as text; every column after them is a count.
const FIRST_NUMERIC_COLUMN = 3

type UsageRecentSessionsTableProps<Row extends UsageRecentSession> = {
  title: React.ReactNode
  description: React.ReactNode
  headings: UsageRecentSessionHeadings
  unknownModel: string
  rows: readonly Row[]
  getActivity: (row: Row) => number
  getTrailingTokens: (row: Row) => number
  getModelSuffix?: (row: Row) => React.ReactNode
}

export function UsageRecentSessionsTable<Row extends UsageRecentSession>({
  title,
  description,
  headings,
  unknownModel,
  rows,
  getActivity,
  getTrailingTokens,
  getModelSuffix
}: UsageRecentSessionsTableProps<Row>): React.JSX.Element {
  const intlLocale = useIntlLocale()
  return (
    <StatsBlock title={title} note={description}>
      <div className="overflow-x-auto">
        <table className="min-w-full text-settings-body tabular-nums">
          <thead>
            <tr className="text-left text-settings-detail text-muted-foreground">
              {headings.map((heading, index) => (
                <th
                  key={heading}
                  className={cn(
                    'pb-1.5 font-normal whitespace-nowrap',
                    index >= FIRST_NUMERIC_COLUMN ? 'pl-4 text-right' : 'pr-4'
                  )}
                >
                  {heading}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.sessionId}
                className="border-t border-settings-divider text-muted-foreground"
              >
                <td className="py-2 pr-4 whitespace-nowrap">
                  {formatSessionTime(row.lastActiveAt, intlLocale)}
                </td>
                <td className="py-2 pr-4 text-foreground">
                  {formatUsageProjectLabel(row.projectLabel)}
                </td>
                <td className="py-2 pr-4">
                  {row.model ?? unknownModel}
                  {getModelSuffix?.(row)}
                </td>
                <td className="py-2 pl-4 text-right">
                  {getActivity(row).toLocaleString(intlLocale)}
                </td>
                <td className="py-2 pl-4 text-right">
                  {formatTokens(row.inputTokens, intlLocale)}
                </td>
                <td className="py-2 pl-4 text-right">
                  {formatTokens(row.outputTokens, intlLocale)}
                </td>
                <td className="py-2 pl-4 text-right">
                  {formatTokens(getTrailingTokens(row), intlLocale)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </StatsBlock>
  )
}
