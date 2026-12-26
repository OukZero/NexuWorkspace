// Skills oficiales de Anthropic (repositorio público anthropics/skills): listar, instalar y quitar.
// Se instalan en ~/.claude/skills, la carpeta donde Claude Code busca las skills personales.
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { SkillInfo } from '../../../shared/types'

const REPO = 'anthropics/skills'
const BRANCH = 'main'
const dirOf = (): string => path.join(os.homedir(), '.claude', 'skills')
const valid = (n: string): boolean => /^[a-z0-9][a-z0-9._-]*$/i.test(n)

interface TreeItem {
  path: string
  type: 'blob' | 'tree'
}
/** Origen de una skill: repo de GitHub, rama y carpeta donde están las skills dentro del repo. */
interface Origen {
  repo: string
  branch: string
  prefix: string // 'skills/' en anthropics/skills; '' si cada skill está en la raíz del repo
}

const OFICIAL: Origen = { repo: REPO, branch: BRANCH, prefix: 'skills/' }
const caches = new Map<string, { at: number; items: TreeItem[] }>()

async function repoTree(o: Origen): Promise<TreeItem[]> {
  const key = `${o.repo}@${o.branch}`
  const c = caches.get(key)
  if (c && Date.now() - c.at < 5 * 60_000) return c.items
  const r = await fetch(`https://api.github.com/repos/${o.repo}/git/trees/${o.branch}?recursive=1`, { headers: { 'User-Agent': 'shutoki-ai-workspace', Accept: 'application/vnd.github+json' } })
  if (!r.ok) throw new Error(`No se pudo consultar el catálogo de skills (HTTP ${r.status}). Revisa tu conexión.`)
  const items = ((await r.json()) as { tree: TreeItem[] }).tree
  caches.set(key, { at: Date.now(), items })
  return items
}

const tree = async (): Promise<TreeItem[]> => (await repoTree(OFICIAL)).filter((i) => i.path.startsWith(OFICIAL.prefix))

const raw = async (o: Origen, p: string): Promise<Buffer> => {
  const r = await fetch(`https://raw.githubusercontent.com/${o.repo}/${o.branch}/${p.split('/').map(encodeURIComponent).join('/')}`)
  if (!r.ok) throw new Error(`No se pudo descargar ${p} (HTTP ${r.status})`)
  return Buffer.from(await r.arrayBuffer())
}

/** Lee `name` y `description` del encabezado YAML de un SKILL.md. */
function front(md: string): { name?: string; description: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md)
  const body = m?.[1] ?? ''
  const get = (k: string): string => {
    const x = new RegExp(`^${k}:\s*(.*)$`, 'm').exec(body)
    if (!x) return ''
    let v = x[1].trim()
    if (/^[>|][+-]?$/.test(v)) {
      const rest = body.slice((x.index ?? 0) + x[0].length).split(/\r?\n/).slice(1)
      const lines: string[] = []
      for (const l of rest) {
        if (/^\s+\S/.test(l)) lines.push(l.trim())
        else break
      }
      v = lines.join(' ')
    }
    return v.replace(/^["']|["']$/g, '')
  }
  return { name: get('name') || undefined, description: get('description') }
}

const installed = (): Set<string> => {
  try {
    return new Set(fs.readdirSync(dirOf(), { withFileTypes: true }).filter((d) => d.isDirectory() && fs.existsSync(path.join(dirOf(), d.name, 'SKILL.md'))).map((d) => d.name))
  } catch {
    return new Set()
  }
}

export async function listSkills(): Promise<SkillInfo[]> {
  const items = await tree()
  const names = [...new Set(items.filter((i) => i.type === 'blob' && /^skills\/[^/]+\/SKILL\.md$/.test(i.path)).map((i) => i.path.split('/')[1]))]
  const have = installed()
  const out = await Promise.all(
    names.map(async (name): Promise<SkillInfo> => {
      let description = ''
      try {
        description = front((await raw(OFICIAL, `skills/${name}/SKILL.md`)).toString('utf8')).description
      } catch {
        /* sin descripción */
      }
      return { name, description, installed: have.has(name), ...(name in RECOMMENDED ? { recommended: true } : {}) }
    })
  )
  // sugeridas de otro repo: la descripción va fija para no hacer una descarga extra al listar
  for (const [name, s] of Object.entries(SUGGESTED)) out.push({ name, description: s.description, installed: have.has(name), suggested: true })
  // las que ya tienes instaladas pero no son oficiales (propias) también se muestran, para poder quitarlas
  for (const n of have) if (!names.includes(n) && !(n in SUGGESTED)) out.push({ name: n, description: front(fs.readFileSync(path.join(dirOf(), n, 'SKILL.md'), 'utf8')).description, installed: true, custom: true })
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

export async function installSkill(name: string): Promise<string> {
  if (!valid(name)) throw new Error('Nombre de skill no válido')
  const sug = SUGGESTED[name]
  const origen: Origen = sug ? { repo: sug.repo, branch: sug.branch, prefix: sug.prefix } : OFICIAL
  const base = `${origen.prefix}${name}/`
  const files = (await repoTree(origen)).filter((i) => i.type === 'blob' && i.path.startsWith(base))
  if (!files.length) throw new Error(sug ? `No se encontró «${name}» en ${origen.repo}` : 'Esa skill no existe en el catálogo oficial')
  const dest = path.join(dirOf(), name)
  const tmp = `${dest}.tmp-${Date.now()}`
  try {
    for (const f of files) {
      const rel = f.path.slice(base.length)
      const target = path.join(tmp, rel)
      if (!path.resolve(target).startsWith(path.resolve(tmp) + path.sep)) continue
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, await raw(origen, f.path))
    }
    fs.rmSync(dest, { recursive: true, force: true })
    fs.renameSync(tmp, dest)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
  return `Skill «${name}» instalada (${files.length} archivo${files.length > 1 ? 's' : ''}). Las conversaciones nuevas ya la pueden usar.`
}

export function removeSkill(name: string): string {
  if (!valid(name)) throw new Error('Nombre de skill no válido')
  fs.rmSync(path.join(dirOf(), name), { recursive: true, force: true })
  return `Skill «${name}» quitada.`
}

// Skills que ayudan a Claude a trabajar con esta app: probar la interfaz en un navegador, diseñar mejor y crear skills propias.
export const RECOMMENDED: Record<string, string> = {
  'webapp-testing': 'Probar la interfaz con un navegador y comprobar que los cambios funcionan',
  'frontend-design': 'Diseño visual más cuidado al crear o cambiar pantallas',
  'skill-creator': 'Crear y mejorar tus propias skills',
  'mcp-builder': 'Crear servidores MCP para conectar Claude con APIs y herramientas propias',
  'web-artifacts-builder': 'Prototipar interfaces con React, Tailwind y shadcn/ui',
  'theme-factory': 'Paletas y temas visuales coherentes para la interfaz',
  'doc-coauthoring': 'Redactar documentación técnica y especificaciones junto a Claude',
  docx: 'Crear y editar documentos de Word (informes, entregables)',
  pdf: 'Leer, rellenar y generar archivos PDF',
  xlsx: 'Crear y editar hojas de cálculo de Excel'
}

// Skills sugeridas de otros repos: se ofrecen en el listado y se instalan solo cuando el usuario lo pide
// (no entran en «instalar recomendadas» ni en el aviso de arranque, porque requieren un servidor MCP y una clave externa).
// Open Higgsfield (alternativa libre a Higgsfield): sus skills guían a Claude para usar las herramientas de su servidor MCP (`oh.py mcp`).
const OPEN_HIGGSFIELD: Origen = { repo: 'synvia-corp/Open-Higgsfield', branch: 'main', prefix: 'studios/skills/' }
const OH_NOTA = ' (Open Higgsfield: necesita su servidor MCP y una clave de VideoRouter, OpenRouter o Vercel)'
export const SUGGESTED: Record<string, Origen & { description: string }> = Object.fromEntries(
  Object.entries({
    'text-to-image': 'Generar una imagen a partir de un texto',
    'edit-image': 'Editar una imagen existente con una instrucción en lenguaje natural',
    'image-upscale': 'Subir la resolución y el detalle de una imagen',
    'text-to-video': 'Generar un vídeo a partir de un texto',
    'image-to-video': 'Animar una imagen fija para convertirla en vídeo',
    'reference-to-video': 'Generar un vídeo guiado por imágenes, vídeos o audio de referencia',
    'motion-control': 'Animar un personaje con el movimiento de otro vídeo',
    'lip-sync': 'Sincronizar labios con un audio nuevo',
    'video-edit': 'Editar un vídeo existente con una instrucción en lenguaje natural',
    'video-upscale': 'Subir la resolución y limpiar un vídeo',
    'video-editor': 'Montar vídeos con cortes, transiciones, subtítulos, logo y música'
  }).map(([name, d]) => [name, { ...OPEN_HIGGSFIELD, description: d + OH_NOTA }])
)

/** Recomendadas que aún no están instaladas (solo mira el disco: funciona sin conexión). */
export const recommendedPending = (): string[] => {
  const have = installed()
  return Object.keys(RECOMMENDED).filter((n) => !have.has(n))
}

export async function installRecommended(): Promise<string> {
  const todo = recommendedPending()
  if (!todo.length) return 'Ya tienes instaladas todas las skills recomendadas.'
  const failed: string[] = []
  for (const n of todo) {
    try {
      await installSkill(n)
    } catch {
      failed.push(n)
    }
  }
  const ok = todo.length - failed.length
  return failed.length ? `Se instalaron ${ok} de ${todo.length}; fallaron: ${failed.join(', ')}. Revisa tu conexión.` : `Se instalaron ${ok} skills recomendadas. Las conversaciones nuevas ya las pueden usar.`
}
