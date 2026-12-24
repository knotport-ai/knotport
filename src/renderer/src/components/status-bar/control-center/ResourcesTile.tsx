import { Activity } from '@/components/icons/motion-line-icons'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import type { StatusBarResourcesView } from '../composition/StatusBarResources'
import { formatMemoryCompact } from '../resources/popover/resource-usage-metrics'
import { useResourceMemorySnapshot } from '../resources/use-resource-memory-snapshot'
import { useResourceViewVisible } from '../resources/use-resource-view-visible'
import { ControlCenterActionTile } from './ControlCenterTile'
import { memoryTrend, trendPoints } from './memory-trend'

const TREND_WIDTH = 30
const TREND_HEIGHT = 14

/** Mounted only while the control center is open, so memory is sampled only while someone can see it. */
export function ResourcesTile({
  resources,
  showMemory,
  onOpen
}: {
  resources: StatusBarResourcesView
  showMemory: boolean
  onOpen: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const visible = useResourceViewVisible()
  useResourceMemorySnapshot(visible && showMemory)
  const snapshot = useAppStore((s) => (showMemory ? s.memorySnapshot : null))
  const points = snapshot ? trendPoints(memoryTrend(snapshot), TREND_WIDTH, TREND_HEIGHT) : ''
  const memory = snapshot ? formatMemoryCompact(snapshot.totalMemory) : null
  return (
    <ControlCenterActionTile
      tileId="resources"
      icon={<Activity size={15} aria-hidden />}
      title={t('resourceManager.resources', 'Resources')}
      attention={resources.warning !== ''}
      onSelect={onOpen}
      trailing={
        points ? (
          <svg
            aria-hidden
            data-memory-trend=""
            width={TREND_WIDTH}
            height={TREND_HEIGHT}
            viewBox={`0 0 ${TREND_WIDTH} ${TREND_HEIGHT}`}
            className="shrink-0 overflow-visible text-muted-foreground"
          >
            <polyline
              points={points}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        ) : undefined
      }
      status={
        resources.warning ? (
          <span className="truncate" title={resources.warning}>
            {resources.warning}
          </span>
        ) : (
          <span className="truncate tabular-nums">
            {memory ? <span className="font-medium text-foreground">{memory}</span> : null}
            {memory && resources.terminals ? ' · ' : null}
            {resources.terminals}
            {memory || resources.terminals
              ? null
              : t('controlCenter.portsAndHosts', 'Ports and hosts')}
          </span>
        )
      }
    />
  )
}
