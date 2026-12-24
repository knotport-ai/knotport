import { Star, StarOff } from 'lucide-react'
import { ContextMenuItem } from '@/components/ui/context-menu'
import { MENU_SHORTCUT_CLASS } from '@/components/ui/menu-item'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import {
  SIDEBAR_STARS_MAX,
  toggleSidebarStar,
  type SidebarStarKey
} from '../../../../../shared/sidebar-list/sidebar-pages'

/** Star puts a bot, person or group in the grid above the lists; Pin keeps a row at the top of its own list. */
export function StarMenuItem({ star }: { star: SidebarStarKey }): React.JSX.Element {
  const t = useTranslate()
  const starred = useAppStore((s) => s.sidebarStars.includes(star))
  const full = useAppStore(
    (s) => toggleSidebarStar(s.sidebarStars, star, s.resolvedSidebarStars) === null
  )
  const toggle = useAppStore((s) => s.toggleSidebarStar)
  return (
    <ContextMenuItem disabled={full} onSelect={() => toggle(star)}>
      {starred ? <StarOff className="size-3.5" /> : <Star className="size-3.5" />}
      {starred ? t('sidebar.star.unstar', 'Unstar') : t('sidebar.star.star', 'Star')}
      {full ? (
        <span className={MENU_SHORTCUT_CLASS}>
          {t('sidebar.star.full', 'Full · {{max}} max', { max: SIDEBAR_STARS_MAX })}
        </span>
      ) : null}
    </ContextMenuItem>
  )
}
