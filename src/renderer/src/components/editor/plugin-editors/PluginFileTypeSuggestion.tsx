// @protected-copy: plugin catalog suggestion banner.

/** Disabled alongside the legacy Plugins UI so editor surfaces never fetch catalog suggestions or route to removed settings. */
export function PluginFileTypeSuggestion(_props: {
  filePath: string
  purpose?: 'open' | 'editor'
}): React.JSX.Element | null {
  return null
}
