// Renders the PWA icons with the pre-installed Playwright Chromium.
// Usage: npm run icons
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { iconSvg } from './icon-art.mjs'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')
const out = new URL('../public/icons/', import.meta.url)

const targets = [
  { file: 'pwa-192.png',          size: 192, opts: { rounded: true } },
  { file: 'pwa-512.png',          size: 512, opts: { rounded: true } },
  { file: 'maskable-512.png',     size: 512, opts: { rounded: false, scale: 0.78 } },
  { file: 'apple-touch-icon.png', size: 180, opts: { rounded: false, scale: 0.9 } },
  { file: 'favicon-32.png',       size: 32,  opts: { rounded: true } },
]

writeFileSync(new URL('icon.svg', out), iconSvg({ rounded: true }))
const browser = await chromium.launch()
const page = await browser.newPage()
for (const { file, size, opts } of targets) {
  await page.setViewportSize({ width: size, height: size })
  const svg = iconSvg(opts).replace('width="512" height="512"', `width="${size}" height="${size}"`)
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`)
  await page.screenshot({ path: new URL(file, out).pathname, omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } })
  console.log('wrote', file)
}
await browser.close()
