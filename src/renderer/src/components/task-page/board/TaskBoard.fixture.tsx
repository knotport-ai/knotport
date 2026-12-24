import { defineFixture } from '../../../component-fixtures/component-fixture'
import {
  TASK_BOARD_COLUMN_IDS,
  type TaskBoardColumnId
} from '../../../../../shared/work-items/task-board-status'
import { TaskBoard } from './TaskBoard'
import type { TaskBoardColumns } from './use-task-board-columns'
import { COLUMNS } from './task-board-fixture-cards'
import { KNOTPORT_COLUMNS } from './task-board-fixture-knotport'

const noop = () => {}
const ACTIONS = {
  openDetails: noop,
  openWorkspace: noop,
  start: noop,
  openInBrowser: noop,
  copyLink: noop,
  hide: noop,
  close: noop
}

const EMPTY_COLUMNS: TaskBoardColumns = {
  todo: [],
  'in-progress': [],
  'needs-you': [],
  'in-review': [],
  done: []
}
const PARTIAL_COLUMNS: TaskBoardColumns = {
  todo: KNOTPORT_COLUMNS.todo.slice(0, 1),
  'in-progress': KNOTPORT_COLUMNS['in-progress'].slice(0, 1),
  'needs-you': KNOTPORT_COLUMNS['needs-you'].slice(0, 1),
  'in-review': [],
  done: []
}

const DONE_FOLDED: TaskBoardColumnId[] = ['done']
const ALL_LOADING: ReadonlySet<TaskBoardColumnId> = new Set(TASK_BOARD_COLUMN_IDS)
const NONE_LOADING: ReadonlySet<TaskBoardColumnId> = new Set()
const NOTHING_FOLDED: TaskBoardColumnId[] = []

function FixtureBoard({
  columns = COLUMNS,
  loading = false,
  collapsed = DONE_FOLDED
}: {
  columns?: TaskBoardColumns
  loading?: boolean
  collapsed?: TaskBoardColumnId[]
}) {
  return (
    <div className="compact-type-scale flex h-[620px] bg-background text-foreground [--rail-page-gutter:24px]">
      <TaskBoard
        columns={columns}
        collapsed={collapsed}
        selectedKey={null}
        loadingColumns={loading ? ALL_LOADING : NONE_LOADING}
        hasMore={false}
        loadingMore={false}
        onLoadMore={noop}
        onSelect={noop}
        actions={ACTIONS}
      />
    </div>
  )
}

export const agents = defineFixture({ width: 1240, render: () => <FixtureBoard /> })
export const knotport = defineFixture({
  width: 1500,
  render: () => <FixtureBoard columns={KNOTPORT_COLUMNS} collapsed={NOTHING_FOLDED} />
})
export const firstLoad = defineFixture({
  width: 1240,
  render: () => <FixtureBoard columns={EMPTY_COLUMNS} loading />
})
export const partialLoad = defineFixture({
  width: 1240,
  render: () => <FixtureBoard columns={PARTIAL_COLUMNS} loading />
})
