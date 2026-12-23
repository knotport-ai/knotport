import { Smartphone } from 'lucide-react'

/** The Phone button's icon; a green dot marks a paired phone. */
export function PhonePairingIcon({
  paired,
  size
}: {
  paired: boolean
  size: number
}): React.JSX.Element {
  return (
    <>
      <svg
        data-phone-pairing-icon=""
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden
        className="motion-safe:group-hover/phone-pairing:-translate-y-[0.5px] motion-safe:group-active/phone-pairing:scale-[0.96] forced-colors:hidden"
      >
        <rect
          x="4.5"
          y="3.25"
          width="13.15"
          height="17.65"
          rx="4.4"
          stroke="currentColor"
          strokeWidth="1.85"
        />
        <path
          d="M9.75 6.05h2.65m-3.37 8.13q2.04 2.35 4.08 0"
          stroke="currentColor"
          strokeWidth="1.38"
          strokeLinecap="round"
        />
        <circle cx="8.74" cy="11.78" r="1.02" fill="currentColor" />
        <circle cx="13.41" cy="11.78" r="1.02" fill="currentColor" />
        <path
          d="M18.6 4.04a2.5 2.5 0 0 1 1.77 1.77m-.78-4.11a5.1 5.1 0 0 1 3.14 3.3"
          stroke="currentColor"
          strokeWidth="1.36"
          strokeLinecap="round"
        />
        {paired && (
          <circle
            data-phone-paired-indicator=""
            cx="22"
            cy="19"
            r="1.75"
            fill="var(--status-success)"
          />
        )}
      </svg>
      <Smartphone
        size={size}
        strokeWidth={1.75}
        className="hidden forced-colors:block"
        aria-hidden
      />
    </>
  )
}
