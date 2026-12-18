import type { ComputerAwakeMode } from '../../../../shared/app-lifecycle/computer-awake-mode'

/** The antenna identifies automatic mode even while the computer is idle. */
export function AwakeFace({
  mode,
  active = true,
  className
}: {
  mode: ComputerAwakeMode
  active?: boolean
  className: string
}): React.JSX.Element {
  const agent = mode === 'auto'
  const idle = agent && !active
  const eyeY = idle ? 8.8 : agent ? 8.58 : 7
  return (
    <svg
      aria-hidden="true"
      className={className}
      data-awake-face={idle ? 'idle' : mode}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.24"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {agent ? (
        <>
          <path d="M8 3.35V1.6" />
          <circle cx="8" cy="1.35" r="1.15" stroke="none" fill="currentColor" />
          <ellipse cx="8" cy="9.15" rx="6.38" ry="5.75" />
        </>
      ) : (
        <circle cx="8" cy="8" r="6.65" />
      )}
      {mode === 'off' ? (
        <>
          <path d="M3.66 7.15q1.32 1.85 2.64 0m3.4 0q1.32 1.85 2.64 0" />
          <ellipse cx="8" cy="10.55" rx=".83" ry=".93" stroke="none" fill="currentColor" />
        </>
      ) : (
        <>
          {[5.62, 10.38].map((x) => (
            <ellipse
              key={x}
              cx={x}
              cy={eyeY}
              rx={idle ? 0.87 : 0.92}
              ry={idle ? 0.89 : agent ? 1.24 : 1.31}
              stroke="none"
              fill="currentColor"
            />
          ))}
          <path
            d={
              idle
                ? 'M6.95 11.26 Q8 11.9 9.05 11.26'
                : agent
                  ? 'M6.9 11.24 Q8 12.04 9.1 11.24'
                  : 'M5.9 10.1 Q8 12.62 10.1 10.1'
            }
          />
        </>
      )}
    </svg>
  )
}
