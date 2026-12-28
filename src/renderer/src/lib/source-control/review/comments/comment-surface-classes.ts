// One surface for every comment list (pull request panels, issue dialogs, Linear and GitLab):
// a pale fill instead of an outline, and no header strip between the author line and the body.

/** A comment, or a thread of comments, on a pale fill. */
export const COMMENT_SURFACE_CLASS = 'min-w-0 overflow-clip rounded-lg bg-foreground/[0.04]'

/** The author line at the top of a comment surface. */
export const COMMENT_HEADER_CLASS = 'flex min-w-0 items-center gap-2 px-3 pt-2.5'

/** The body under the author line, at the same inset. */
export const COMMENT_BODY_CLASS = 'min-w-0 px-3 pt-1.5 pb-3'

/** A small state label inside a comment, such as resolved: a wash, never an outline. */
export const COMMENT_TAG_CLASS =
  'shrink-0 rounded-full bg-status-wash px-1.5 py-0.5 text-[11px] text-muted-foreground'
