import { Smartphone } from '@/components/icons/motion-line-icons'

/** The Phone button's icon; a green dot marks a paired phone. */
export function PhonePairingIcon({
  paired,
  size
}: {
  paired: boolean
  size: number
}): React.JSX.Element {
  return (
    <span data-phone-pairing-icon="" className="relative block">
      <Smartphone size={size} strokeWidth={1.75} className="block" aria-hidden />
      {paired ? (
        <span
          data-phone-paired-indicator=""
          className="absolute right-0 bottom-0 size-[5px] rounded-full bg-status-success forced-color-adjust-none"
        />
      ) : null}
    </span>
  )
}
