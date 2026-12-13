import type { GitFileStatus } from '../../../../../shared/git/status/git-status-types'
import type { OpenFile } from '../../../store/slices/editor/types/open-file'
import type { TabDragItemData } from '../../tab-group/drag/tab-drag-data'
import type { DropIndicator } from '../strip/drop-indicator'

export type EditorFileTabProps = {
  file: OpenFile & { tabId?: string }
  color?: string | null
  isActive: boolean
  isPinned: boolean
  hasTabsToRight: boolean
  hasTabsToLeft: boolean
  tabCount: number
  gitStatus: GitFileStatus | null
  onActivate: () => void
  onClose: () => void
  onCloseOthers: () => void
  onCloseToRight: () => void
  onCloseToLeft: () => void
  onCloseSplitPane?: () => void
  onCloseAll: () => void
  onMakePermanent?: () => void
  onTogglePin: () => void
  onSetTabColor?: (color: string | null) => void
  dragData: TabDragItemData
  dropIndicator?: DropIndicator
}
