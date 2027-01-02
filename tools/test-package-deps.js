// Hito 14: el instalador lleva lo que el proceso principal necesita, y nada de lo excluido es necesario.
const { test } = require('node:test')
const assert = require('node:assert')
const { externals, plan } = require('./package-deps')
const pkg = require('../package.json')

test('package.json excluye exactamente lo que no se usa en ejecución', () => assert.deepStrictEqual(pkg.build.files, plan().files))

test('lo imprescindible viaja', () => {
  const { needed, excluded } = plan()
  for (const name of ['exceljs', 'playwright-core', 'msedge-tts', 'electron-updater', '@supabase/supabase-js', '@huggingface/transformers', 'onnxruntime-node', 'onnxruntime-common', 'sharp', 'node-pty', 'ffmpeg-static', 'smol-toml', '@babel/parser', '@lezer/markdown'])
    assert.ok(needed.includes(name), name)
  for (const name of externals()) assert.ok(!excluded.includes(name), name)
})
