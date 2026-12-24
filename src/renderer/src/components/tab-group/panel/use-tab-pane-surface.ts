import { useMemo, type CSSProperties } from 'react'
import { useForcedColorsPalette } from '@/hooks/theme/use-forced-colors-palette'
import { useSystemPrefersDark } from '@/hooks/theme/use-system-prefers-dark'
import {
  resolveEffectiveTerminalAppearance,
  type EffectiveTerminalAppearance
} from '@/lib/terminal/appearance/terminal-theme'
import { useAppStore } from '@/store/index'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import { isTerminalBackgroundLight } from '../../../../../shared/terminal-themes/terminal-title-contrast'

export type TabPaneSurfaceStyle = CSSProperties & {
  '--tab-surface'?: string
  '--tab-pane-foreground'?: string
}

/** What a terminal's tab is painted with, so the tab and the terminal below it stay one shape. */
export function terminalTabSurface(
  appearance: Pick<EffectiveTerminalAppearance, 'mode' | 'theme' | 'forcedColors'>,
  backgroundOpacity: GlobalSettings['terminalBackgroundOpacity']
): TabPaneSurfaceStyle | undefined {
  const background = appearance.theme?.background
  if (!background || appearance.forcedColors) {
    return undefined
  }
  const opacity = Math.min(1, Math.max(0, backgroundOpacity ?? 1))
  const light = isTerminalBackgroundLight(background, {
    appSurface: appearance.mode,
    backgroundOpacity: opacity
  })
  return {
    '--tab-surface':
      opacity < 1
        ? `color-mix(in srgb, ${background} ${opacity * 100}%, var(--shell-card-surface))`
        : background,
    // A light terminal in a dark window, or the reverse, needs its own label color.
    ...(light === (appearance.mode === 'light')
      ? {}
      : { '--tab-pane-foreground': light ? '#18181b' : '#fafafa' })
  }
}

/** Terminals bring their own background; every other pane, a terminal's chat view included, is the card's color. */
export function useTabPaneSurface(
  activeTab: Tab | null | undefined
): TabPaneSurfaceStyle | undefined {
  const settings = useAppStore((state) => state.settings)
  const systemPrefersDark = useSystemPrefersDark()
  const forcedColors = useForcedColorsPalette()
  const isTerminal = activeTab?.contentType === 'terminal' && activeTab.viewMode !== 'chat'
  return useMemo(
    () =>
      isTerminal && settings
        ? terminalTabSurface(
            resolveEffectiveTerminalAppearance(settings, systemPrefersDark, forcedColors),
            settings.terminalBackgroundOpacity
          )
        : undefined,
    [isTerminal, settings, systemPrefersDark, forcedColors]
  )
}
