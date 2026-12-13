const icons = import.meta.glob<string>('../../../../resources/{ghostty,gwindows_logo}.svg', {
  query: '?url',
  import: 'default',
  eager: true
})
export const ghosttyIcon = icons['../../../../resources/ghostty.svg']
export const gitForWindowsLogoUrl = icons['../../../../resources/gwindows_logo.svg']
