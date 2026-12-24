// The house style every bot picture is drawn in. The tile, tilt, crop and eyes are fixed here; only the
// character on them comes from the person, so any agent's drawing sits with the others.

const flat = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** The words that say who to draw, from a description, an attached picture, or both. */
function characterLine(what: string, reference: string | null): string {
  if (!reference) {
    return flat(what)
  }
  const also = what ? ` Also: ${flat(what)}.` : ''
  return `The character in ${reference}. Redraw that same character in the style below: keep its hair or fur colour, silhouette, headwear, ears and glasses, and drop its pose, background, clothes and facial features.${also}`
}

/** Asks for a moving drawing. `reference` says where the attached picture is, if there is one. */
export function avatarDrawingPrompt(what: string, reference: string | null = null): string {
  return `You draw character heads as hand-written SVG, in one house style. Draw this character:

${characterLine(what, reference)}

THE STYLE
A big soft head leans into a dark square from the lower left, tilted about 18 degrees, so close that the left, the bottom and a little of the top are cut off. A wedge of empty charcoal stays in the upper right. Flat, soft anime vector shapes. The face is almost empty: two tall capsule eyes and a hint of blush, nothing else. The character is told entirely by hair or fur, ears, horns, headwear and colour. Calm, sweet, very clean.

HOW TO BUILD IT
You draw the head UPRIGHT and facing front. One fixed transform tilts and crops it. Copy this skeleton exactly and fill the groups:

<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
<rect width="120" height="120" fill="#1A1A1D"/>
<g data-anim="head" transform="translate(-15 14) rotate(18 60 66)">
<g data-anim="back">…everything behind the face: back hair, wool or fur mass, far side of headwear, neck and a little shoulder…</g>
<g data-anim="ears">…ears, horns or feather tufts that rise from the head, both sides (leave out if none)…</g>
<path …/> the face
<ellipse …/><ellipse …/> the blush
<g data-anim="eyes">…two capsules…</g>
<g data-anim="hair">…what lies over the forehead and cheeks: fringe and side locks, wool edge, brow feathers, fur markings…</g>
<g data-anim="prop">…headwear or accessory on top: headband, hat, glasses, headphones, ribbon (leave out if none)…</g>
</g>
</svg>
You may put a group earlier or later when the overlap needs it, for example ears in front of hair, or a headphone band behind ears.

Upright coordinates, before the tilt:
- Face: one wide, soft, rounded shape centred on (60,67), about 76 wide and 60 high, x 22 to 98, y 38 to 98, fullest at the cheeks with a gentle round chin. Warm ivory #FFF9F2 or #FDF3EA. Animals get this ivory face too, set inside their fur, wool or feathers.
- Eyes: exactly two equal upright capsules: <rect x="39" y="57" width="8" height="23" rx="4"/> and <rect x="73" y="57" width="8" height="23" rx="4"/>. One solid saturated colour that belongs to the character (deep blue, warm brown, berry, violet, moss, amber-brown), never plain black. Each may carry one small pale glint, a capsule about 2.4 by 6 near its top left. Hair and fur never cover the eyes. Glasses are worn on the eyes, never on the forehead: one round, unfilled frame about 25 across centred on each capsule, joined by a short bridge.
- Blush: two ovals about 11 by 6 at (33,84) and (87,84), a pale pink such as #F9D5CF, barely there.
- Hair, wool, fur or feathers: a big full mass around the face with one round, dome-shaped outline: crown near (60,6), curving down through about (18,28) and (102,28) to x 6 and x 114 at y 65. Only below y 65 may it spread wider, and there it must run on past the crop, down to y 165 and out to x -30 on the left, so no gap shows at the bottom left when the head moves. On the right it stays inside x 114 all the way down. Never a flat slab or a square corner behind the head.
- Ears, horns, tufts, hats and bands sit between y -16 and 30 and x 14 to 106. Make them large and simple. The right-hand one is the most visible; both should be seen.

DRAWING IT WELL
- Shapes are large, closed, flowing C-curve paths with clean tapered tips. Hair is a few big overlapping locks: a fringe that covers the forehead with 4 to 6 pointed locks of different widths, the longest reaching down between the eyes to about y 66 and the others ending just above them, and a longer side lock on each side framing the cheeks. Each lock is a leaf shape with two curved sides, sweeping the same way as its neighbours; never a zigzag or saw-tooth edge. Wool is one closed cloud with 10 to 14 big uneven bumps, and a smaller scalloped opening for the face; it has no locks or strands. Never build hair or fur from separate circles.
- An animal is an animal, not a person in costume: no fringe, no side locks, no long hair. Its "hair" group is the soft edge of its fur, wool or feathers around the ivory face: a smooth curve, a widow's peak, a heart-shaped face disc or gentle scallops, whichever that species has, with two or three small tufts at the cheeks and crown. Give it the species' true ears, horns or crest, in the right place and shape, and its real markings.
- Cel shading, flat fills only: each material has its base colour, one darker tone for the under-layers and the shadow inside the hair, and one lighter tone for one or two broad highlight shapes. No outlines, no gradients, no blur.
- Give the back layer the darker tone, so the front locks read against it. Dark hair or fur must be clearly lighter than the charcoal behind it (for black fur use a blue-grey such as #3B3F4E, with a lighter #565B6E edge shape).
- Colours are soft and harmonious, 3 to 5 besides the ivory. Keep the character's real colours; do not bleach it.
- 18 to 45 shapes, under 12 KB.

NEVER: a mouth, nose, beak, muzzle, whiskers, teeth, eyelashes, round eyes, eye whites, brows, black outlines, text, logos, hands, weapons, circles or frames around the picture, twinkles, sparkles, stars or floating particles. No shape, not even a fur marking or a highlight, is a four-pointed star. If the animal has a beak or snout, leave it out.

Allowed elements: svg, g, rect, path, circle, ellipse, polygon, line, polyline, defs, clipPath. Presentation attributes only: no style, class, filter, mask, image, use, script, animation or links.

Answer with the SVG and nothing else. Do not use tools or write files.`
}

/** Asks for one still picture from an agent's own image tool. */
export function avatarPicturePrompt(what: string, reference: string | null = null): string {
  return `Make exactly one square image with your image generation tool, then stop. Character: ${characterLine(what, reference)}
Style: a minimal, flat, soft cel-shaded anime vector illustration of the head only, in extreme close-up. The head fills 85 to 90 percent of the frame, leans in from the lower left corner and is tilted clockwise about 20 degrees, so the top of the head leans to the right and the eye on the right side of the picture sits clearly lower than the eye on the left. It is seen exactly from the front, never turned to the side. Hair, face and ears are cut off by the left and bottom edges and slightly by the top. The background is one solid charcoal black, #1A1A1D, and an empty wedge of it stays in the upper right corner. The rounded chin is still visible close to the bottom edge.
The face is large, rounded and warm ivory white, with very faint oval blush. The eyes are two tall vertical capsules, equal and parallel, about three times as high as wide, with straight sides and round ends, in one solid colour that suits the character, tilted with the head and fully visible; at most one small pale glint in each. There is no mouth and no nose, and also no beak, muzzle, whiskers or eyelashes. An animal gets the same smooth, plain, rounded ivory face, set inside its own fur, wool or feathers, with nothing drawn or shaded where its snout would be.
The character is recognised by hair or fur colour, silhouette, ears, horns and headwear. Large clean simple shapes with smooth edges, two or three flat tones per material, no fine strands, no lines or outlines of any colour, no gradients.
No text, logo, frame, circle, hands, weapons, sparkles, stars or particles. The square is filled to its edges with straight corners. Run no shell commands and edit no files.`
}
