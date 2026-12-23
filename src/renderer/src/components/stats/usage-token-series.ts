/** Token kinds keep one color in every provider's chart: neutral for new tokens, the theme accent for cached ones. */
export const USAGE_TOKEN_SERIES_CLASS = {
  input: 'bg-foreground',
  output: 'bg-muted-foreground',
  cached: 'bg-theme-accent/50',
  secondary: 'bg-theme-accent'
} as const
