// Packs the game into the single HTML file KING GAME accepts: node tools/build-site.js -> dist/king-draw.html
const fs = require('node:fs')
const path = require('node:path')
const root = path.join(__dirname, '..')
const SERVER = 'https://king-draw.zwnt45602.workers.dev' // address of the deployed rooms server; empty hides "play with friends"

function build(server = SERVER) {
  const text = (file) => fs.readFileSync(path.join(root, file), 'utf8')
  const data = (file, mime) => `data:${mime};base64,${fs.readFileSync(path.join(root, file)).toString('base64')}`
  const images = Object.fromEntries(fs.readdirSync(path.join(root, 'assets')).filter((f) => f.endsWith('.webp')).map((f) => [f.slice(0, -5), data(`assets/${f}`, 'image/webp')]))
  const styles = { 'assets/fonts/fonts.css': text('assets/fonts/fonts.css').replace(/url\('\.\/([^']+)'\)/g, (_, f) => `url(${data(`assets/fonts/${f}`, 'font/woff2')})`) }

  return text('index.html')
    .replace('name="king-draw-server" content=""', `name="king-draw-server" content="${server}"`)
    .replace(/<link rel="stylesheet" href="([^"]+)">/g, (_, f) => `<style>${styles[f] || text(f)}</style>`)
    .replace(/(src|href)="assets\/(\w+)\.webp"/g, (_, attr, name) => `${attr}="${images[name]}"`)
    .replace(/<script src="(js\/[^"]+)"><\/script>/g, (_, f) => `<script>${text(f).replace(/<\/script/gi, '<\\/script')}</script>`)
    .replace('</head>', () => `<script>window.KING_ASSETS=${JSON.stringify(images)}</script>\n</head>`)
}

if (require.main === module) {
  const out = path.join(root, 'dist', 'king-draw.html'), html = build()
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, html)
  console.log(`dist/king-draw.html  ${Math.round(Buffer.byteLength(html) / 1024)} KB`)
}
module.exports = { build }
