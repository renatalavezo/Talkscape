// Source artwork for the TalkScape app icon (derived from the Logo component:
// terracotta sun, botanical-green hills, brown + pink waves). The sun carries a
// small tail so it reads as a speech bubble — "Talk" rising over the "scape".
// Run `npm run icons` to regenerate public/icons/*.png from this file.
export const PALETTE = {
  cream: '#F9F1E9', terracotta: '#E27B1B', green: '#2D4A1D',
  greenSoft: '#4F6B3A', brown: '#924325', pink: '#EEADC1',
}

// `scale` shrinks the artwork around the centre (maskable icons need a safe zone).
export function iconSvg({ rounded = true, scale = 1 } = {}) {
  const P = PALETTE
  const r = rounded ? 112 : 0
  const t = (1 - scale) * 256
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <defs><clipPath id="c"><rect width="512" height="512" rx="${r}"/></clipPath></defs>
  <g clip-path="url(#c)">
    <rect width="512" height="512" fill="${P.cream}"/>
    <g transform="translate(0 ${t}) scale(1 ${scale})">
      <path d="M-20 372 C 70 300 170 300 250 346 C 320 300 420 292 532 350 V 900 H -20 Z" fill="${P.greenSoft}"/>
      <path d="M-20 400 C 90 336 200 350 290 392 C 370 356 450 356 532 384 V 900 H -20 Z" fill="${P.green}"/>
    </g>
    <g transform="translate(${t} ${t}) scale(${scale})">
      <path d="M272 112a92 92 0 1 1-58 163l-44 16 14-42A92 92 0 0 1 272 112z" fill="${P.terracotta}"/>
      <path d="M40 418 Q 150 392 256 418 T 472 414" stroke="${P.brown}" stroke-width="13" fill="none" stroke-linecap="round"/>
      <path d="M40 448 Q 150 422 256 448 T 472 444" stroke="${P.pink}" stroke-width="11" fill="none" stroke-linecap="round"/>
    </g>
  </g>
</svg>`
}
