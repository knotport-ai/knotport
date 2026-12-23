import orangeLight from '../../../assets/app-icons/orange-light.webp?url'
import orangeDark from '../../../assets/app-icons/orange-dark.webp?url'
import caramelLight from '../../../assets/app-icons/caramel-light.webp?url'
import caramelDark from '../../../assets/app-icons/caramel-dark.webp?url'
import coralLight from '../../../assets/app-icons/coral-light.webp?url'
import coralDark from '../../../assets/app-icons/coral-dark.webp?url'
import glacierLight from '../../../assets/app-icons/glacier-light.webp?url'
import glacierDark from '../../../assets/app-icons/glacier-dark.webp?url'
import milkLight from '../../../assets/app-icons/milk-light.webp?url'
import milkDark from '../../../assets/app-icons/milk-dark.webp?url'
import quietLight from '../../../assets/app-icons/quiet-light.webp?url'
import quietDark from '../../../assets/app-icons/quiet-dark.webp?url'
import {
  normalizeAppIconId,
  type AppIconId
} from '../../../../../shared/app-lifecycle/identity/app-icon'

const icons = {
  orange: { light: orangeLight, dark: orangeDark },
  caramel: { light: caramelLight, dark: caramelDark },
  coral: { light: coralLight, dark: coralDark },
  glacier: { light: glacierLight, dark: glacierDark },
  milk: { light: milkLight, dark: milkDark },
  quiet: { light: quietLight, dark: quietDark }
} satisfies Record<AppIconId, { light: string; dark: string }>

export function getBuiltInAppIconUrl(value: unknown, isDark = false): string {
  return icons[normalizeAppIconId(value)][isDark ? 'dark' : 'light']
}
