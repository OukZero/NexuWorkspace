// Comprueba el contraste (WCAG) de cada tema de src/renderer/src/theme.ts: texto y texto atenuado sobre fondo y paneles.
// Uso: node tools/contrast-themes.js   (sale con código 1 si algún tema no llega al mínimo)
const fs = require('fs')
const src = fs.readFileSync(require('path').join(__dirname, '../src/renderer/src/theme.ts'), 'utf8')
const lum = (h) => {
  const v = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]
}
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05) }
const re = /^\s*(\w+):\s*mk\(\s*(?:'([^']*)'\s*,\s*'(?:light|dark)'\s*,)?\s*\{([^}]*)\}/gm
const re2 = /^\s*(\w+):\s*mk\('([^']*)',\s*'(light|dark)',\s*\{([^}]*)\}/gms
let bad = 0, n = 0
for (const m of src.matchAll(re2)) {
  const c = Object.fromEntries([...m[4].matchAll(/(\w+):\s*'(#[0-9a-fA-F]{6})'/g)].map((x) => [x[1], x[2]]))
  if (!c.text) continue
  n++
  const checks = [['texto/fondo', c.text, c.bg, 4.5], ['texto/panel', c.text, c.panel, 4.5], ['texto/panel2', c.text, c.panel2, 4.5], ['atenuado/fondo', c.muted, c.bg, 3.5], ['atenuado/panel', c.muted, c.panel, 3.5], ['atenuado/panel2', c.muted, c.panel2, 3]]
  for (const [name, f, b, min] of checks) {
    const r = ratio(f, b)
    if (r < min) { bad++; console.log(`✗ ${m[1]} (${m[3]}) ${name}: ${r.toFixed(2)} < ${min}`) }
  }
}
console.log(`${n} temas revisados, ${bad} fallos`)
process.exit(bad ? 1 : 0)
