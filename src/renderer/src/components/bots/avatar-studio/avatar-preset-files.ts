// The drawings the app ships, by file name: the name a bot's picture travels to teammates as.
const files = import.meta.glob<string>('./presets/*.svg', {
  eager: true,
  query: '?raw',
  import: 'default'
})

export const AVATAR_PRESET_FILES: ReadonlyMap<string, string> = new Map(
  Object.entries(files).map(([path, svg]) => [path.replace(/^.*\//, '').replace(/\.svg$/, ''), svg])
)
