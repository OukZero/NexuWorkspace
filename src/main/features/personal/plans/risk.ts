// Evaluación de riesgo de un plan (Hito 4). Pura y determinista: se calcula a partir de las ACCIONES REALES (archivos y operación),
// nunca de cómo las describa el modelo. Se vuelve a calcular tras ejecutar sobre el diff real y se compara con lo planificado.
import type { PersonalPlanFile, PersonalPlanRisk } from '../../../../shared/types'
import { isSensitiveFile } from '../conversations/guard'

export type RiskCode = 'delete' | 'outside' | 'sensitive' | 'vcs' | 'deps-dir' | 'excluded' | 'dependencies' | 'migration' | 'infra' | 'scripts' | 'config' | 'multi'

/** Etiquetas para la interfaz y los informes. */
export const RISK_LABEL: Record<RiskCode, string> = {
  delete: 'Borra archivos (requiere tu autorización específica)',
  outside: 'Ruta fuera del proyecto autorizado',
  sensitive: 'Archivo sensible (credenciales, claves, entorno)',
  vcs: 'Metadatos de Git o copias aisladas',
  'deps-dir': 'Carpeta de dependencias instaladas',
  excluded: 'Carpeta excluida por privacidad',
  dependencies: 'Cambia dependencias (manifiestos o lockfiles)',
  migration: 'Toca migraciones o esquema de base de datos',
  infra: 'Toca infraestructura o CI (Docker, workflows, despliegue)',
  scripts: 'Crea o cambia scripts ejecutables',
  config: 'Cambia configuración del proyecto',
  multi: 'Cambio amplio en muchos archivos'
}
/** Prohibido siempre en un plan: el plan no se puede aprobar mientras contenga algo de esto. */
const BLOCKED: RiskCode[] = ['delete', 'outside', 'sensitive', 'vcs', 'deps-dir', 'excluded']
/** Exige un reconocimiento específico del usuario además de la aprobación del plan. */
const NEEDS_ACK: RiskCode[] = ['dependencies', 'migration', 'infra', 'scripts', 'multi']
export const MULTI_FILES = 8

const MANIFESTS = /(^|\/)(package\.json|package-lock\.json|yarn\.lock|pnpm-lock\.yaml|requirements[\w.-]*\.txt|pyproject\.toml|poetry\.lock|pipfile(\.lock)?|pom\.xml|build\.gradle(\.kts)?|settings\.gradle(\.kts)?|gradle\.properties|go\.mod|go\.sum|cargo\.toml|cargo\.lock|composer\.(json|lock)|gemfile(\.lock)?|packages\.config|directory\.packages\.props|[\w.-]+\.(csproj|fsproj|vbproj|sln))$/i
const MIGRATION = /(^|\/)(migrations?|db\/migrate|prisma|alembic|flyway|liquibase)(\/|$)|\.sql$|(^|\/)schema\.prisma$/i
const INFRA = /(^|\/)(dockerfile[\w.-]*|docker-compose[\w.-]*\.ya?ml|jenkinsfile|azure-pipelines[\w.-]*\.ya?ml|\.gitlab-ci\.ya?ml|\.github\/workflows\/.*|k8s\/.*|helm\/.*|terraform\/.*|[\w.-]+\.tf|[\w.-]+\.tfvars)$/i
const SCRIPTS = /\.(ps1|sh|bat|cmd|psm1|vbs)$/i
const CONFIG = /(^|\/)(tsconfig[\w.-]*\.json|jsconfig\.json|vite\.config[\w.-]*|webpack\.config[\w.-]*|rollup\.config[\w.-]*|\.eslintrc[\w.-]*|eslint\.config[\w.-]*|\.prettierrc[\w.-]*|\.editorconfig|\.babelrc[\w.-]*|babel\.config[\w.-]*|next\.config[\w.-]*|application[\w-]*\.(properties|ya?ml)|appsettings[\w.-]*\.json|web\.config|\.npmrc|\.nvmrc|electron-builder[\w.-]*|electron\.vite\.config[\w.-]*)$/i

const norm = (p: string): string => p.replace(/\\/g, '/').replace(/^\.\//, '')

/** Códigos de riesgo de UN archivo según su ruta y la operación. `excludedRel`: subcarpetas excluidas (relativas, con «/»). */
export function fileCodes(file: Pick<PersonalPlanFile, 'path' | 'action'>, excludedRel: string[] = []): RiskCode[] {
  const p = norm(file.path)
  const out = new Set<RiskCode>()
  if (file.action === 'delete') out.add('delete')
  if (!p || p.startsWith('/') || /^[a-z]:/i.test(p) || p.split('/').includes('..') || /[\0]/.test(p)) {
    out.add('outside')
    return [...out]
  }
  const low = p.toLowerCase()
  if (low.split('/').some((s) => s === '.git' || s === '.shutoki-worktrees')) out.add('vcs')
  if (low.split('/').includes('node_modules')) out.add('deps-dir')
  if (isSensitiveFile(p) || /(^|\/)\.env(\.|$)/i.test(p)) out.add('sensitive')
  if (excludedRel.some((x) => low === x.toLowerCase() || low.startsWith(x.toLowerCase() + '/'))) out.add('excluded')
  if (MANIFESTS.test(p)) out.add('dependencies')
  if (MIGRATION.test(p)) out.add('migration')
  if (INFRA.test(p)) out.add('infra')
  if (SCRIPTS.test(p)) out.add('scripts')
  if (CONFIG.test(p)) out.add('config')
  return [...out]
}

/** Evalúa un conjunto de archivos. `blocked` impide aprobar; `ack` pide un reconocimiento explícito por categoría. */
export function assessRisk(files: Pick<PersonalPlanFile, 'path' | 'action'>[], excludedRel: string[] = [], deletesPlanned = false): PersonalPlanRisk {
  const all = new Set<RiskCode>()
  const byCode: Partial<Record<RiskCode, string[]>> = {}
  for (const f of files) {
    for (const c of fileCodes(f, excludedRel)) {
      all.add(c)
      ;(byCode[c] ??= []).push(norm(f.path))
    }
  }
  if (files.length > MULTI_FILES) {
    all.add('multi')
    byCode.multi = [`${files.length} archivos`]
  }
  // un borrado que figura en el plan deja de estar prohibido, pero exige su propio reconocimiento; fuera del plan sigue prohibido
  const blocked = BLOCKED.filter((c) => all.has(c) && !(deletesPlanned && c === 'delete'))
  const ack = [...(deletesPlanned && all.has('delete') ? (['delete'] as RiskCode[]) : []), ...NEEDS_ACK.filter((c) => all.has(c))]
  const level: PersonalPlanRisk['level'] = blocked.length ? 'forbidden' : ack.length ? 'high' : all.has('config') || files.length > 3 ? 'medium' : 'low'
  const reasons = [...all].map((c) => `${RISK_LABEL[c]}${byCode[c]?.length ? `: ${byCode[c]!.slice(0, 4).join(', ')}${byCode[c]!.length > 4 ? '…' : ''}` : ''}`)
  return { level, reasons, ack, blocked }
}
