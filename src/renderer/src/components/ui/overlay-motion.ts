/** Shared entrances for floating layers; keyframes live in overlay-motion.css. Opacity settles in
 *  170ms while the shape is still travelling, and leaving is always quicker than arriving. */

const REDUCED_MOTION_FADE =
  'motion-reduce:data-[state=open]:animate-[overlay-fade-in_120ms_var(--ease-out)] motion-reduce:data-[state=closed]:animate-[overlay-fade-out_120ms_var(--ease-in)_forwards]'

/** A menu or popover grows out of its trigger: the layer sets its own Radix transform origin. */
export const POP_OVERLAY_MOTION_CLASS = `data-[side=bottom]:[--overlay-enter-y:-6px] data-[side=top]:[--overlay-enter-y:6px] data-[side=left]:[--overlay-enter-x:6px] data-[side=right]:[--overlay-enter-x:-6px] data-[state=open]:animate-[overlay-pop-in_360ms_var(--ease-pop),overlay-fade-in_170ms_var(--ease-out)] data-[state=closed]:animate-[overlay-leave_130ms_var(--ease-in)_forwards] ${REDUCED_MOTION_FADE}`

/** Swaps a layer in place, for a panel that must keep its bounds beside its trigger. */
export const FADE_OVERLAY_MOTION_CLASS = `data-[state=open]:animate-[overlay-fade-in_170ms_var(--ease-out)] data-[state=closed]:animate-[overlay-fade-out_130ms_var(--ease-in)_forwards] ${REDUCED_MOTION_FADE}`

/** A centered dialog springs up 8px from 94%. Surfaces that must not scale add DIALOG_FADE_ONLY_CLASS. */
export const DIALOG_MOTION_CLASS = `data-[state=open]:animate-[overlay-dialog-in_var(--dur-large)_var(--ease-spring),overlay-fade-in_170ms_var(--ease-out)] data-[state=closed]:animate-[overlay-leave_160ms_var(--ease-in)_forwards] ${REDUCED_MOTION_FADE}`

/** Overrides DIALOG_MOTION_CLASS for media and panes whose edges would visibly slide. */
export const DIALOG_FADE_ONLY_CLASS =
  'data-[state=open]:animate-[overlay-fade-in_170ms_var(--ease-out)] data-[state=closed]:animate-[overlay-fade-out_160ms_var(--ease-in)_forwards]'

export const SCRIM_MOTION_CLASS =
  'data-[state=open]:animate-[overlay-fade-in_220ms_var(--ease-out)] data-[state=closed]:animate-[overlay-fade-out_160ms_var(--ease-in)_forwards] motion-reduce:data-[state=open]:animate-[overlay-fade-in_120ms_var(--ease-out)] motion-reduce:data-[state=closed]:animate-[overlay-fade-out_120ms_var(--ease-in)_forwards]'
