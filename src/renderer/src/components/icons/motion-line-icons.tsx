import { forwardRef } from 'react'
import type React from 'react'
import type { LucideProps } from 'lucide-react'
import type { KubaiIconComponent } from 'kubai-icons-react/line'
import KubaiActivity from 'kubai-icons-react/line/icons/activity'
import KubaiAtSign from 'kubai-icons-react/line/icons/at-sign'
import KubaiBell from 'kubai-icons-react/line/icons/bell'
import KubaiBlocks from 'kubai-icons-react/line/icons/blocks'
import KubaiBot from 'kubai-icons-react/line/icons/bot'
import KubaiBug from 'kubai-icons-react/line/icons/bug'
import KubaiCalendarClock from 'kubai-icons-react/line/icons/calendar-clock'
import KubaiChartBar from 'kubai-icons-react/line/icons/chart-bar'
import KubaiChartColumnIncreasing from 'kubai-icons-react/line/icons/chart-column-increasing'
import KubaiCircleArrowUp from 'kubai-icons-react/line/icons/circle-arrow-up'
import KubaiCircleCheck from 'kubai-icons-react/line/icons/circle-check'
import KubaiCircleEllipsis from 'kubai-icons-react/line/icons/circle-ellipsis'
import KubaiColumns2 from 'kubai-icons-react/line/icons/columns-2'
import KubaiCopy from 'kubai-icons-react/line/icons/copy'
import KubaiCrosshair from 'kubai-icons-react/line/icons/crosshair'
import KubaiCube from 'kubai-icons-react/line/icons/cube'
import KubaiDownload from 'kubai-icons-react/line/icons/download'
import KubaiEraser from 'kubai-icons-react/line/icons/eraser'
import KubaiEye from 'kubai-icons-react/line/icons/eye'
import KubaiFile from 'kubai-icons-react/line/icons/file'
import KubaiFileArchive from 'kubai-icons-react/line/icons/file-archive'
import KubaiFileCode from 'kubai-icons-react/line/icons/file-code'
import KubaiFileDiff from 'kubai-icons-react/line/icons/file-diff'
import KubaiFileImage from 'kubai-icons-react/line/icons/file-image'
import KubaiFileMusic from 'kubai-icons-react/line/icons/file-music'
import KubaiFilePlus from 'kubai-icons-react/line/icons/file-plus'
import KubaiFileSpreadsheet from 'kubai-icons-react/line/icons/file-spreadsheet'
import KubaiFileText from 'kubai-icons-react/line/icons/file-text'
import KubaiFileVideo from 'kubai-icons-react/line/icons/file-video'
import KubaiFiles from 'kubai-icons-react/line/icons/files'
import KubaiFilter from 'kubai-icons-react/line/icons/filter'
import KubaiFlask from 'kubai-icons-react/line/icons/flask'
import KubaiFolderPlus from 'kubai-icons-react/line/icons/folder-plus'
import KubaiGauge from 'kubai-icons-react/line/icons/gauge'
import KubaiGitBranch from 'kubai-icons-react/line/icons/git-branch'
import KubaiGitFork from 'kubai-icons-react/line/icons/git-fork'
import KubaiGlobe from 'kubai-icons-react/line/icons/globe'
import KubaiHammer from 'kubai-icons-react/line/icons/hammer'
import KubaiHistory from 'kubai-icons-react/line/icons/history'
import KubaiHome from 'kubai-icons-react/line/icons/home'
import KubaiInbox from 'kubai-icons-react/line/icons/inbox'
import KubaiKanban from 'kubai-icons-react/line/icons/kanban'
import KubaiKeyboard from 'kubai-icons-react/line/icons/keyboard'
import KubaiLaptop from 'kubai-icons-react/line/icons/laptop'
import KubaiListChecks from 'kubai-icons-react/line/icons/list-checks'
import KubaiListTodo from 'kubai-icons-react/line/icons/list-todo'
import KubaiLockKeyhole from 'kubai-icons-react/line/icons/lock-keyhole'
import KubaiLockKeyholeOpen from 'kubai-icons-react/line/icons/lock-keyhole-open'
import KubaiMessageSquare from 'kubai-icons-react/line/icons/message-square'
import KubaiMessageSquarePlus from 'kubai-icons-react/line/icons/message-square-plus'
import KubaiMessages from 'kubai-icons-react/line/icons/messages'
import KubaiMic from 'kubai-icons-react/line/icons/mic'
import KubaiMousePointerClick from 'kubai-icons-react/line/icons/mouse-pointer-click'
import KubaiNetwork from 'kubai-icons-react/line/icons/network'
import KubaiNotebookText from 'kubai-icons-react/line/icons/notebook-text'
import KubaiMoon from 'kubai-icons-react/line/icons/moon'
import KubaiPackage from 'kubai-icons-react/line/icons/package'
import KubaiPaintbrush from 'kubai-icons-react/line/icons/paintbrush'
import KubaiPalette from 'kubai-icons-react/line/icons/palette'
import KubaiPanelsTopLeft from 'kubai-icons-react/line/icons/panels-top-left'
import KubaiPictureInPicture from 'kubai-icons-react/line/icons/picture-in-picture'
import KubaiPlay from 'kubai-icons-react/line/icons/play'
import KubaiPlug from 'kubai-icons-react/line/icons/plug'
import KubaiRotateCw from 'kubai-icons-react/line/icons/rotate-cw'
import KubaiSave from 'kubai-icons-react/line/icons/save'
import KubaiSearch from 'kubai-icons-react/line/icons/search'
import KubaiServer from 'kubai-icons-react/line/icons/server'
import KubaiSettings from 'kubai-icons-react/line/icons/settings'
import KubaiShieldCheck from 'kubai-icons-react/line/icons/shield-check'
import KubaiShrink from 'kubai-icons-react/line/icons/shrink'
import KubaiSliders from 'kubai-icons-react/line/icons/sliders'
import KubaiSmartphone from 'kubai-icons-react/line/icons/smartphone'
import KubaiSquareSlash from 'kubai-icons-react/line/icons/square-slash'
import KubaiSquareTerminal from 'kubai-icons-react/line/icons/square-terminal'
import KubaiTabletSmartphone from 'kubai-icons-react/line/icons/tablet-smartphone'
import KubaiTarget from 'kubai-icons-react/line/icons/target'
import KubaiTerminal from 'kubai-icons-react/line/icons/terminal'
import KubaiTextCursorInput from 'kubai-icons-react/line/icons/text-cursor-input'
import KubaiUserCog from 'kubai-icons-react/line/icons/user-cog'
import KubaiUserPlus from 'kubai-icons-react/line/icons/user-plus'
import KubaiUserRound from 'kubai-icons-react/line/icons/user-round'
import KubaiUsers from 'kubai-icons-react/line/icons/users'
import KubaiWorkflow from 'kubai-icons-react/line/icons/workflow'
import KubaiWrench from 'kubai-icons-react/line/icons/wrench'
import { setFrameClock } from 'kubai-icons/runtime'
import { nextPacedFrame, pacedFrames } from '@/lib/window-activity/paced-frames'
import { usePrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'

const STEPS_PER_SECOND = 60

// Every icon in motion steps in the same frame. Each used to run a loop of its own at the display's full rate, and
// crossing a row of buttons leaves several of them running.
setFrameClock({
  request: (step) => pacedFrames.request(step, nextPacedFrame(performance.now(), STEPS_PER_SECOND)),
  cancel: (id) => pacedFrames.cancel(id)
})

/** Menu rows thin their icons with CSS on the <svg>, which can't reach Kubai's paths; pass this inside a menu item. */
export const MENU_ICON_STROKE_WIDTH = 1.5

/** Plain strokes, or the same strokes over a light fill of the text colour, for a selected control. */
export type LineIconVariant = 'outline' | 'solid-tint'

type MotionLineIconComponent = React.ForwardRefExoticComponent<
  Omit<LucideProps, 'ref'> & { variant?: LineIconVariant } & React.RefAttributes<SVGSVGElement>
>

/**
 * Kubai's line style on lucide's 24 px grid, with lucide's props. The motion plays once when the surrounding button,
 * tab or menu item is hovered or keyboard-focused, and never under reduced motion; `data-kubai-still` turns it off for
 * a whole list.
 */
function lineIcon(
  Icon: KubaiIconComponent,
  trigger: React.ComponentProps<KubaiIconComponent>['trigger'] = 'auto'
): MotionLineIconComponent {
  return forwardRef(function MotionLineIcon(
    { absoluteStrokeWidth: _absoluteStrokeWidth, strokeWidth = 2, ...props },
    ref
  ) {
    // Kubai reads reduced motion only when an icon mounts; this follows a change while the app is open.
    const reduceMotion = usePrefersReducedMotion()
    return (
      <Icon
        ref={ref}
        trigger={reduceMotion ? 'none' : trigger}
        strokeWidth={Number(strokeWidth)}
        {...props}
      />
    )
  })
}

export const Activity = lineIcon(KubaiActivity)
export const AtSign = lineIcon(KubaiAtSign)
export const Bell = lineIcon(KubaiBell)
export const Blocks = lineIcon(KubaiBlocks)
export const Bot = lineIcon(KubaiBot)
export const Bug = lineIcon(KubaiBug)
export const CalendarClock = lineIcon(KubaiCalendarClock)
export const ChartBar = lineIcon(KubaiChartBar)
export const ChartColumnIncreasing = lineIcon(KubaiChartColumnIncreasing)
export const CircleArrowUp = lineIcon(KubaiCircleArrowUp)
export const CircleCheck = lineIcon(KubaiCircleCheck)
export const CircleEllipsis = lineIcon(KubaiCircleEllipsis)
export const Columns2 = lineIcon(KubaiColumns2)
export const Copy = lineIcon(KubaiCopy)
export const Crosshair = lineIcon(KubaiCrosshair)
export const Cube = lineIcon(KubaiCube)
export const Download = lineIcon(KubaiDownload)
export const Eraser = lineIcon(KubaiEraser)
export const Eye = lineIcon(KubaiEye)
// The marks of a sent file stay still: the pointer crosses them on the way to every file.
export const File = lineIcon(KubaiFile, 'none')
export const FileArchive = lineIcon(KubaiFileArchive, 'none')
export const FileCode = lineIcon(KubaiFileCode, 'none')
export const FileImage = lineIcon(KubaiFileImage, 'none')
export const FileMusic = lineIcon(KubaiFileMusic, 'none')
export const FileSpreadsheet = lineIcon(KubaiFileSpreadsheet, 'none')
export const FileVideo = lineIcon(KubaiFileVideo, 'none')
export const FileDiff = lineIcon(KubaiFileDiff)
export const FilePlus = lineIcon(KubaiFilePlus)
export const FileText = lineIcon(KubaiFileText)
export const Files = lineIcon(KubaiFiles)
export const Filter = lineIcon(KubaiFilter)
export const Flask = lineIcon(KubaiFlask)
export const FolderPlus = lineIcon(KubaiFolderPlus)
export const Gauge = lineIcon(KubaiGauge)
export const GitBranch = lineIcon(KubaiGitBranch)
export const GitFork = lineIcon(KubaiGitFork)
// Globe and Workflow stay still: their motion loops for as long as the pointer rests on the control.
export const Globe = lineIcon(KubaiGlobe, 'none')
export const Hammer = lineIcon(KubaiHammer)
export const History = lineIcon(KubaiHistory)
export const Home = lineIcon(KubaiHome)
export const Inbox = lineIcon(KubaiInbox)
export const Kanban = lineIcon(KubaiKanban)
export const Keyboard = lineIcon(KubaiKeyboard)
export const Laptop = lineIcon(KubaiLaptop)
export const ListChecks = lineIcon(KubaiListChecks)
export const ListTodo = lineIcon(KubaiListTodo)
export const LockKeyhole = lineIcon(KubaiLockKeyhole)
export const LockKeyholeOpen = lineIcon(KubaiLockKeyholeOpen)
export const MessageSquare = lineIcon(KubaiMessageSquare)
export const MessageSquarePlus = lineIcon(KubaiMessageSquarePlus)
export const Messages = lineIcon(KubaiMessages)
export const Mic = lineIcon(KubaiMic)
export const MousePointerClick = lineIcon(KubaiMousePointerClick)
export const Network = lineIcon(KubaiNetwork)
export const NotebookText = lineIcon(KubaiNotebookText)
export const Package = lineIcon(KubaiPackage)
export const Paintbrush = lineIcon(KubaiPaintbrush)
export const Moon = lineIcon(KubaiMoon)
export const Palette = lineIcon(KubaiPalette)
export const PanelsTopLeft = lineIcon(KubaiPanelsTopLeft)
export const PictureInPicture = lineIcon(KubaiPictureInPicture)
export const Play = lineIcon(KubaiPlay)
export const Plug = lineIcon(KubaiPlug)
export const RotateCw = lineIcon(KubaiRotateCw)
export const Save = lineIcon(KubaiSave)
export const Search = lineIcon(KubaiSearch)
export const Server = lineIcon(KubaiServer)
export const Settings = lineIcon(KubaiSettings)
export const ShieldCheck = lineIcon(KubaiShieldCheck)
export const Shrink = lineIcon(KubaiShrink)
export const Sliders = lineIcon(KubaiSliders)
export const Smartphone = lineIcon(KubaiSmartphone)
export const SquareSlash = lineIcon(KubaiSquareSlash)
export const SquareTerminal = lineIcon(KubaiSquareTerminal)
export const TabletSmartphone = lineIcon(KubaiTabletSmartphone)
export const Target = lineIcon(KubaiTarget)
export const Terminal = lineIcon(KubaiTerminal)
export const TextCursorInput = lineIcon(KubaiTextCursorInput)
export const UserCog = lineIcon(KubaiUserCog)
export const UserPlus = lineIcon(KubaiUserPlus)
export const UserRound = lineIcon(KubaiUserRound)
export const Users = lineIcon(KubaiUsers)
export const Workflow = lineIcon(KubaiWorkflow, 'none')
export const Wrench = lineIcon(KubaiWrench)
