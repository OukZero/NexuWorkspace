// Lectura de manifiestos y lockfiles de un repo autorizado. Solo lectura, sin ejecutar ni instalar nada.
// Los manifiestos son los que el descubrimiento ya indexó (respeta exclusiones y archivos sensibles); los lockfiles se
// buscan junto a ellos. Nada fuera de la raíz, ni enlaces, ni archivos enormes.
import { lstatSync, readFileSync, realpathSync } from 'fs'
import { dirname, join, sep } from 'path'
import type { BrainRepo } from './derive'
import { isStackManifest, LOCK_NAMES, pyName, readStack } from './stack'
import type { Stack, StackDep, StackFile } from './stack'

const MAX_BYTES = 15 * 1024 * 1024
const MAX_FILES = 60

const cache = new Map<string, { stamp: string; stack: Stack }>()

function stampOf(root: string, rel: string): { path: string; stamp: string } | null {
  try {
    const path = join(root, rel)
    const st = lstatSync(path)
    // un enlace (del archivo o de una carpeta intermedia) podría apuntar fuera del proyecto autorizado
    if (!st.isFile() || st.size > MAX_BYTES) return null
    const real = realpathSync(dirname(path)) + sep
    if (!real.toLowerCase().startsWith((realpathSync(root) + sep).toLowerCase())) return null
    return { path, stamp: `${rel}:${st.mtimeMs}:${st.size}` }
  } catch {
    return null
  }
}

/** Stack de un repo. Se recalcula solo si cambió algún archivo (mtime o tamaño). */
export function repoStack(root: string, indexed: string[]): Stack {
  const manifests = indexed.map((r) => r.replace(/\\/g, '/')).filter((r) => !r.split('/').includes('..') && isStackManifest(r))
  if (!manifests.includes('package.json')) manifests.push('package.json')
  const dirs = new Set(['', ...manifests.map((r) => (r.includes('/') ? r.slice(0, r.lastIndexOf('/') + 1) : ''))])
  const wanted = [
    ...manifests.sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b)).slice(0, MAX_FILES),
    ...[...dirs].slice(0, MAX_FILES).flatMap((d) => [...LOCK_NAMES, 'Directory.Packages.props', 'gradle/libs.versions.toml'].map((n) => d + n))
  ]
  const found = [...new Set(wanted)].flatMap((rel) => {
    const s = stampOf(root, rel)
    return s ? [{ rel, ...s }] : []
  })
  const stamp = found.map((f) => f.stamp).join('|')
  const prev = cache.get(root)
  if (prev?.stamp === stamp) return prev.stack
  const files: StackFile[] = found.flatMap((f) => {
    try {
      return [{ rel: f.rel, content: readFileSync(f.path, 'utf8').replace(/^﻿/, '') }]
    } catch {
      return []
    }
  })
  const stack = readStack(files)
  cache.set(root, { stamp, stack })
  return stack
}

/** Completa lo que declaró el análisis del proyecto (`deps`) con ecosistema, alcance, versión resuelta y lo que el análisis no lee. */
export function mergeStack(deps: BrainRepo['deps'], stack: Stack): BrainRepo['deps'] {
  const key = (d: { name: string }): string => pyName(d.name)
  const byName = new Map<string, StackDep>()
  for (const d of stack.direct) if (!byName.has(key(d))) byName.set(key(d), d)
  const used = new Set<string>()
  const out: BrainRepo['deps'] = deps.map((d) => {
    const s = byName.get(key(d))
    if (!s) return d
    used.add(key(d))
    return { ...s, name: d.name, version: d.version || s.version }
  })
  for (const [k, s] of byName) if (!used.has(k)) out.push(s)
  return out
}
