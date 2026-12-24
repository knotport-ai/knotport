import {
  useFloatingWorkspaceShortcutLabel,
  withShortcutHint
} from '@/lib/keyboard/with-shortcut-hint'
import { selectFloatingWorkspaceHasUnread } from '@/store/workspaces/floating/floating-workspace-unread-selector'
import { useAppStore } from '@/store/index'
import { PanelsTopLeft } from 'lucide-react'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { PluginStatusBarItems } from './plugins/PluginStatusBarItems'
import { WorkspaceCleanupStatusChip } from '../workspace-cleanup/removal/run/WorkspaceCleanupStatusChip'
import { TOGGLE_FLOATING_TERMINAL_EVENT } from '@/components/floating-terminal/workspace/floating-workspace-open-intent'
import { FloatingTerminalIconContextMenu } from '@/components/floating-terminal/trigger/FloatingTerminalIconContextMenu'
import { scrollStripSidewaysOnWheel } from '../tab-bar/strip/tab-strip-scroll-metrics'
import { isLocalDesktopHost } from '@/app-shell/platform/web-client-location'
import { bindUsageLimitFooter } from './usage/usage-limit-footer'
import { GitBlameStatusSegment } from './GitBlameStatusSegment'

const PetStatusSegment = lazyWithRetry(() =>
  import('./PetStatusSegment').then((module) => ({ default: module.PetStatusSegment }))
)
/** Vertical wheel scrolls the segments sideways, as the tab strip does; React's onWheel is passive. */
function attachSidewaysWheel(el: HTMLDivElement | null): (() => void) | undefined {
  if (!el) {
    return undefined
  }
  const onWheel = (event: WheelEvent): void => {
    scrollStripSidewaysOnWheel(el, event)
  }
  el.addEventListener('wheel', onWheel, { passive: false })
  return () => el.removeEventListener('wheel', onWheel)
}

export type StatusBarProps = {
  floatingTerminalOpen: boolean
}

/**
 * The strip at the foot of the sidebar, for what the person turned on (plugins, Git blame, the pet, the floating
 * workspace) and for short notices. It takes no room while it holds none of them.
 */
export function StatusBarSurface({ floatingTerminalOpen }: StatusBarProps): React.JSX.Element {
  const t = useTranslate()
  // Memoized labels still need to follow language changes.
  useTranslation()
  const floatingTerminalShortcut = useFloatingWorkspaceShortcutLabel('floatingTerminal.toggle')
  // Why: reuse the floating-button's unread dot so activity shows for either trigger location (see FloatingTerminalToggleButton).
  const hasFloatingUnread = useAppStore(selectFloatingWorkspaceHasUnread)
  const showFloatingTerminalToggle = useAppStore(
    (s) =>
      s.settings?.floatingTerminalEnabled === true &&
      s.settings.floatingTerminalTriggerLocation === 'status-bar'
  )
  // Only experimentalPet controls this segment, so it cannot be toggled twice.
  const petEnabled = useAppStore((s) => s.settings?.experimentalPet === true)
  const showGitBlame = useAppStore((s) => s.statusBarItems.includes('git-blame'))
  const floatingTerminalActionLabel = floatingTerminalOpen
    ? t('auto.components.status.bar.floatingWorkspace.minimize', 'Minimize Floating Workspace')
    : t('auto.components.status.bar.floatingWorkspace.show', 'Show Floating Workspace')
  const showFloatingWorkspaceAttentionDot = !floatingTerminalOpen && hasFloatingUnread
  return (
    <div
      data-knotport-status-bar=""
      // Why: one line at any width. overflow-clip (not hidden) so focus can't scroll the bar; the clip margin spares focus rings and badge dots.
      className="relative mx-2 mb-3 flex h-10 shrink-0 items-center gap-2 overflow-clip px-1 text-xs whitespace-nowrap select-none [overflow-clip-margin:3px] not-has-[button,[data-status-strip-item]]:hidden"
    >
      {/* It scrolls rather than compresses, and the row's padding keeps edge badges and focus rings inside the scroll box. */}
      <div
        ref={attachSidewaysWheel}
        className="-mx-1 flex min-w-0 items-center self-stretch overflow-x-auto scrollbar-none"
      >
        <div className="flex w-max items-center gap-1.5 px-1">
          <span ref={bindUsageLimitFooter} className="inline-flex gap-1.5 empty:hidden" />
          {isLocalDesktopHost() ? <PluginStatusBarItems /> : null}
          {showGitBlame ? <GitBlameStatusSegment /> : null}
          <React.Suspense fallback={null}>
            {petEnabled ? <PetStatusSegment /> : null}
          </React.Suspense>
          {showFloatingTerminalToggle && (
            <FloatingTerminalIconContextMenu currentLocation="status-bar" className="relative">
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    className="relative inline-flex size-5 cursor-pointer items-center justify-center rounded bg-secondary text-secondary-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
                    aria-label={
                      showFloatingWorkspaceAttentionDot
                        ? t(
                            'auto.components.status.bar.StatusBar.floatingTerminalNewActivity',
                            '{{label}}, new activity',
                            { label: floatingTerminalActionLabel }
                          )
                        : floatingTerminalActionLabel
                    }
                    onClick={() => {
                      window.dispatchEvent(new CustomEvent(TOGGLE_FLOATING_TERMINAL_EVENT))
                    }}
                  >
                    <PanelsTopLeft className="size-3.5" />
                    {showFloatingWorkspaceAttentionDot ? (
                      // Why: amber = Knotport's "needs attention" convention; ring matches the fill so the dot reads on the icon.
                      <span
                        aria-hidden
                        data-floating-terminal-attention
                        className="pointer-events-none absolute right-0.5 top-0.5 size-1.5 rounded-full bg-annotation-highlight ring-1 ring-secondary"
                      />
                    ) : null}
                  </button>
                </TooltipTrigger>
                <TooltipContent side="top" sideOffset={6}>
                  {withShortcutHint(floatingTerminalActionLabel, floatingTerminalShortcut)}
                </TooltipContent>
              </Tooltip>
            </FloatingTerminalIconContextMenu>
          )}
        </div>
      </div>

      {/* Why outside the scrolling strip: cleanup progress must stay in view at any width. */}
      <WorkspaceCleanupStatusChip />
    </div>
  )
}
