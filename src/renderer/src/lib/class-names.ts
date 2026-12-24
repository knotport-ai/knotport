import { clsx, type ClassValue } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

// Unregistered, tailwind-merge reads the theme's extra text steps as colors and drops them.
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      spacing: ['pill'],
      text: [
        '2xs',
        '3xs',
        'chat-code',
        'settings-metric',
        'settings-metric-lead',
        'settings-stat',
        'settings-heading',
        'settings-body',
        'settings-subtitle',
        'settings-detail',
        'settings-caption',
        'settings-badge'
      ]
    }
  }
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
