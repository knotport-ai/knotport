import React, { useState } from 'react'
import { toast } from 'sonner'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useTranslate } from '@/i18n/use-translate'
import { HelpMenuItems, QuickTipsMenuItemContent } from './HelpMenuItems'

export type SetupMilestones = { done: number; total: number }

/** Unified Quick tips row (opens the Quick tips modal). `badge` shows done/total as text when incomplete. */
export function QuickTipsMenuItem({
  milestones,
  progress = 'ring'
}: {
  milestones: SetupMilestones | null
  progress?: 'ring' | 'badge'
}): React.JSX.Element {
  return <QuickTipsMenuItemContent milestones={milestones} progress={progress} />
}

/** Help's menu rows, so the same Help can open from its own button or as a More submenu. */
export type HelpMenuController = {
  items: React.ReactNode
}

/** `grouped`: links in one group, then updates + restart (the rail's account menu, which has its own groups above). */
export type HelpMenuDividers = 'default' | 'grouped'

export function useHelpMenuController(
  milestones: SetupMilestones | null,
  dividers: HelpMenuDividers = 'default'
): HelpMenuController {
  const t = useTranslate()
  const [isRestartingKnotport, setIsRestartingKnotport] = useState(false)
  const mountedRef = useMountedRef()

  // Owned here, not by the menu items: selecting Restart closes the menu and unmounts the items,
  // so a failure handled there would never clear isRestartingKnotport or show the error.
  const handleRestartKnotport = (): void => {
    if (isRestartingKnotport) {
      return
    }
    setIsRestartingKnotport(true)
    toast.info(
      t('auto.components.sidebar.SidebarSettingsHelpMenu.5161eef55d', 'Restarting Knotport…')
    )
    void window.api.app.restart().catch((error) => {
      if (mountedRef.current) {
        setIsRestartingKnotport(false)
        toast.error(
          t(
            'auto.components.sidebar.SidebarSettingsHelpMenu.4e8f5710d3',
            "Couldn't restart Knotport."
          ),
          { description: error instanceof Error ? error.message : undefined }
        )
      }
    })
  }

  return {
    items: (
      <HelpMenuItems
        milestones={milestones}
        dividers={dividers}
        isRestartingKnotport={isRestartingKnotport}
        onRestartKnotport={handleRestartKnotport}
      />
    )
  }
}
