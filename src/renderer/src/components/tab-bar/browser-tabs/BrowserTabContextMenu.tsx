import { CopyX, Files, Pin, PinOff, Volume2, VolumeX, X } from 'lucide-react'
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator
} from '@/components/ui/context-menu'
import type { BrowserWorkspace } from '../../../../../shared/browser/workspaces/browser-workspace-types'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { TabWorkspaceLayoutMenuSection } from '../pane-actions/TabWorkspaceLayoutMenuSection'
import { CopyTabIdMenuItem } from '../pane-actions/CopyTabIdMenuItem'
import { resolveBrowserTabReferencePageId } from '../pane-actions/tab-reference'
import { BrowserTabOpenExternallyItem } from './browser-tab-open-externally-item'
import { CloseSplitPaneMenuItem } from '../pane-actions/CloseSplitPaneMenuItem'
import { TabColorPickerRow } from '../terminal-tabs/TabColorPickerRow'

export function BrowserTabContextMenu({
  tab,
  color,
  unifiedTabId,
  groupId,
  isPinned,
  tabCount,
  showAudioControl,
  audioMuted,
  toggleAudioMutedLabel,
  onToggleAudioMuted,
  onDuplicate,
  onTogglePin,
  onSetTabColor,
  onClose,
  onCloseOthers,
  onCloseSplitPane,
  onOpenExternally
}: {
  tab: BrowserWorkspace
  color?: string | null
  unifiedTabId: string
  groupId: string
  isPinned: boolean
  tabCount: number
  showAudioControl: boolean
  audioMuted: boolean
  toggleAudioMutedLabel: string
  onToggleAudioMuted: () => void
  onDuplicate?: () => void
  onTogglePin: () => void
  onSetTabColor?: (color: string | null) => void
  onClose: () => void
  onCloseOthers: () => void
  onCloseSplitPane?: () => void
  onOpenExternally: (url: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const browserPageId = useAppStore((s) =>
    resolveBrowserTabReferencePageId(
      tab,
      s.browserPagesByWorkspace,
      s.remoteBrowserPageHandlesByPageId
    )
  )
  return (
    <ContextMenuContent
      animation="none"
      className="min-w-[13rem] max-w-[calc(100vw-1rem)] whitespace-nowrap"
    >
      <TabWorkspaceLayoutMenuSection
        unifiedTabId={unifiedTabId}
        groupId={groupId}
        trailingSeparator
      />
      {onDuplicate ? (
        <>
          <ContextMenuItem onSelect={onDuplicate}>
            <Files className="size-3.5" />
            {t('auto.components.tab.bar.BrowserTab.5d6e89891f', 'Duplicate Tab')}
          </ContextMenuItem>
          <ContextMenuSeparator />
        </>
      ) : null}
      <ContextMenuItem onSelect={onTogglePin}>
        {isPinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
        {isPinned
          ? t('auto.components.tab.bar.BrowserTab.c5aaee8c39', 'Unpin Tab')
          : t('auto.components.tab.bar.BrowserTab.911542656f', 'Pin Tab')}
      </ContextMenuItem>
      {showAudioControl ? (
        <ContextMenuItem onSelect={onToggleAudioMuted}>
          {audioMuted ? <Volume2 className="size-3.5" /> : <VolumeX className="size-3.5" />}
          {toggleAudioMutedLabel}
        </ContextMenuItem>
      ) : null}
      <CopyTabIdMenuItem
        menuKind="context"
        reference={{ unifiedTabId, kind: 'browser', browserPageId }}
      />
      <ContextMenuSeparator />
      <ContextMenuItem onSelect={() => !isPinned && onClose()} disabled={isPinned}>
        <X className="size-3.5" />
        {t('auto.components.tab.bar.BrowserTab.1611a1324b', 'Close')}
      </ContextMenuItem>
      <ContextMenuItem onSelect={onCloseOthers} disabled={tabCount <= 1}>
        <CopyX className="size-3.5" />
        {t('components.tab.bar.BrowserTab.closeOthers', 'Close Others')}
      </ContextMenuItem>
      <CloseSplitPaneMenuItem menuKind="context" onCloseSplitPane={onCloseSplitPane} />
      <BrowserTabOpenExternallyItem tab={tab} onOpen={onOpenExternally} />
      {onSetTabColor ? (
        <>
          <ContextMenuSeparator />
          <TabColorPickerRow selectedColor={color} onSelectColor={onSetTabColor} />
        </>
      ) : null}
    </ContextMenuContent>
  )
}
