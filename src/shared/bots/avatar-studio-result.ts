/** What `bots.avatar.draw` answers. */
export type AvatarStudioFailure =
  | 'canceled'
  | 'busy'
  | 'no-image-tool'
  | 'bad-reference'
  | 'no-drawing'
  | 'no-image'
  | 'failed'

export type AvatarStudioResult =
  | { ok: true; kind: 'drawing'; svg: string }
  | { ok: true; kind: 'picture'; mediaType: string; image: string }
  | {
      ok: false
      reason: AvatarStudioFailure
      /** What the agent said went wrong, for `failed`. */
      detail?: string
    }
