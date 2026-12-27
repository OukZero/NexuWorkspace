// Proveedor CLI simulado para las pruebas: guarda lo que recibe (argumentos y stdin) y responde sin red ni Claude real.
// Uso: node fake-cli.js <claude|copilot|gemini> [args…]; la captura va a capture.jsonl junto a este archivo.
const fs = require('fs')
const path = require('path')
const [name, ...argv] = process.argv.slice(2)
let stdin = ''
let done = false
function finish() {
  if (done) return
  done = true
  fs.appendFileSync(path.join(__dirname, 'capture.jsonl'), JSON.stringify({ name, argv, stdin }) + '\n')
  if (name === 'claude') {
    console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'fake-session' }))
    console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'ok', session_id: 'fake-session', usage: { input_tokens: 1, output_tokens: 1 } }))
  } else console.log('ok')
  setTimeout(() => process.exit(0), 100)
}
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => {
  stdin += d
  // Claude recibe un mensaje por línea y la app puede dejar stdin abierto (aprobaciones): basta con la primera línea
  if (name === 'claude' && stdin.includes('\n')) finish()
})
process.stdin.on('end', finish)
