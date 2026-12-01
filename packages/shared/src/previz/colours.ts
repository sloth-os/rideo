/**
 * The 3D-Editor's cast palette, in order, named for the reviewer and the prompts (its figures are mannequins of one
 * colour each: docs/design/previz.md#the-render).
 */
const FIGURE_COLOURS: [string, [number, number, number]][] = [
  ['orange', [0xff, 0x8a, 0x3d]],
  ['blue', [0x3d, 0x8b, 0xff]],
  ['green', [0x3d, 0xbe, 0x6b]],
  ['purple', [0xa3, 0x5b, 0xff]],
  ['yellow', [0xf2, 0xc2, 0x30]],
  ['pink', [0xff, 0x5f, 0xa2]],
  ['teal', [0x2e, 0xc4, 0xc4]],
  ['red', [0xe5, 0x48, 0x4d]],
  ['white', [0xf0, 0xf0, 0xf0]],
  ['grey', [0x8a, 0x8f, 0x98]],
  ['black', [0x20, 0x20, 0x20]],
  ['brown', [0x8b, 0x5a, 0x2b]],
];

/** The nearest colour name of a figure's `#rrggbb` colour. */
export function figureColourName(hex: string): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!m) return 'grey';
  const rgb = [m[1], m[2], m[3]].map((h) => Number.parseInt(h!, 16));
  let best = 'grey';
  let dist = Number.POSITIVE_INFINITY;
  for (const [name, c] of FIGURE_COLOURS) {
    const d = c.reduce((sum, v, i) => sum + (v - rgb[i]!) ** 2, 0);
    if (d < dist) {
      dist = d;
      best = name;
    }
  }
  return best;
}
