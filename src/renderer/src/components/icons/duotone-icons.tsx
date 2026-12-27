import { forwardRef } from 'react'
import type React from 'react'
import type { KubaiIconComponent, KubaiIconProps } from 'kubai-icons-react/duotone'
import KubaiBot from 'kubai-icons-react/duotone/icons/bot'
import KubaiCircleCheck from 'kubai-icons-react/duotone/icons/circle-check'
import KubaiFile from 'kubai-icons-react/duotone/icons/file'
import KubaiFolder from 'kubai-icons-react/duotone/icons/folder'
import KubaiGitBranch from 'kubai-icons-react/duotone/icons/git-branch'
import KubaiGlobe from 'kubai-icons-react/duotone/icons/globe'
import KubaiHistory from 'kubai-icons-react/duotone/icons/history'
import KubaiInbox from 'kubai-icons-react/duotone/icons/inbox'
import KubaiKeyRound from 'kubai-icons-react/duotone/icons/key-round'
import KubaiListChecks from 'kubai-icons-react/duotone/icons/list-checks'
import KubaiLockKeyhole from 'kubai-icons-react/duotone/icons/lock-keyhole'
import KubaiMessagesSquare from 'kubai-icons-react/duotone/icons/messages-square'
import KubaiPlug from 'kubai-icons-react/duotone/icons/plug'
import KubaiSearch from 'kubai-icons-react/duotone/icons/search'
import KubaiServer from 'kubai-icons-react/duotone/icons/server'
import KubaiSmartphone from 'kubai-icons-react/duotone/icons/smartphone'
import KubaiTerminal from 'kubai-icons-react/duotone/icons/terminal'
import KubaiTriangleAlert from 'kubai-icons-react/duotone/icons/triangle-alert'
import KubaiUsers from 'kubai-icons-react/duotone/icons/users'
import KubaiWifiOff from 'kubai-icons-react/duotone/icons/wifi-off'
import KubaiWorkflow from 'kubai-icons-react/duotone/icons/workflow'
import { usePrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'

export type DuotoneIconComponent = React.ForwardRefExoticComponent<
  Omit<KubaiIconProps, 'ref'> & React.RefAttributes<SVGSVGElement>
>

/**
 * Local adapter over `kubai-icons-react/duotone` (0.28.2).
 * Empty-state illustrations stay still by default (`trigger="none"`), inherit their mark colour
 * from `currentColor`, and derive their 38% body fill from `--kd-b`.
 */
function duotoneIcon(
  Icon: KubaiIconComponent,
  defaultTrigger: KubaiIconProps['trigger'] = 'none'
): DuotoneIconComponent {
  return forwardRef(function DuotoneIcon({ trigger, ...props }, ref) {
    const reduceMotion = usePrefersReducedMotion()
    return (
      <Icon ref={ref} trigger={reduceMotion ? 'none' : (trigger ?? defaultTrigger)} {...props} />
    )
  })
}

export const DuotoneAlertTriangle = duotoneIcon(KubaiTriangleAlert)
export const DuotoneBot = duotoneIcon(KubaiBot)
export const DuotoneCircleCheck = duotoneIcon(KubaiCircleCheck)
export const DuotoneFile = duotoneIcon(KubaiFile)
export const DuotoneFolder = duotoneIcon(KubaiFolder)
export const DuotoneGitBranch = duotoneIcon(KubaiGitBranch)
export const DuotoneGlobe = duotoneIcon(KubaiGlobe)
export const DuotoneHistory = duotoneIcon(KubaiHistory)
export const DuotoneInbox = duotoneIcon(KubaiInbox)
export const DuotoneKeyRound = duotoneIcon(KubaiKeyRound)
export const DuotoneListChecks = duotoneIcon(KubaiListChecks)
export const DuotoneLockKeyhole = duotoneIcon(KubaiLockKeyhole)
export const DuotoneMessages = duotoneIcon(KubaiMessagesSquare)
export const DuotonePlug = duotoneIcon(KubaiPlug)
export const DuotoneSearch = duotoneIcon(KubaiSearch)
export const DuotoneServer = duotoneIcon(KubaiServer)
export const DuotoneSmartphone = duotoneIcon(KubaiSmartphone)
export const DuotoneTerminal = duotoneIcon(KubaiTerminal)
export const DuotoneUsers = duotoneIcon(KubaiUsers)
export const DuotoneWifiOff = duotoneIcon(KubaiWifiOff)
export const DuotoneWorkflow = duotoneIcon(KubaiWorkflow)
