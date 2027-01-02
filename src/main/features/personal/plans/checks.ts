// Comprobaciones que declara el proyecto (Hito 4). Se ejecutan SOLO aisladas: ver sandbox.ts. El modelo nunca aporta comandos: solo ids
// que salen de lo que el proyecto declara (scripts de package.json, .NET, Cargo, Go). Independiente de las tareas.
import fs from 'node:fs'
import path from 'node:path'

export interface CheckDef {
  id: string
  label: string
  command: string
  /** Necesita node_modules instalado en la copia (que no tiene: no se enlaza ni se copia). */
  needsModules: boolean
}

const NPM_ORDER: [string, string][] = [['typecheck', 'Tipos'], ['lint', 'Lint'], ['test', 'Pruebas'], ['build', 'Compilación']]

/** Comprobaciones disponibles según los archivos del proyecto. Solo lee manifiestos de la raíz. */
export function detectChecks(root: string): CheckDef[] {
  const out: CheckDef[] = []
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { scripts?: Record<string, string> }
    const s = pkg.scripts ?? {}
    for (const [id, label] of NPM_ORDER) {
      if (!s[id]) continue
      // `npm test` imprime el script; los vacíos de plantilla («no test specified») no cuentan como pruebas
      if (id === 'test' && /no test specified/i.test(s[id])) continue
      out.push({ id, label, command: id === 'test' ? 'npm test --silent' : `npm run ${id} --silent`, needsModules: true })
    }
  } catch {
    /* sin package.json */
  }
  const has = (f: string): boolean => fs.existsSync(path.join(root, f))
  try {
    const names = fs.readdirSync(root)
    if (names.some((n) => /\.(sln|csproj)$/i.test(n))) out.push({ id: 'dotnet-build', label: 'Compilación .NET', command: 'dotnet build --nologo -v q', needsModules: false })
  } catch {
    /* ilegible */
  }
  if (has('Cargo.toml')) out.push({ id: 'cargo-check', label: 'Cargo check', command: 'cargo check -q', needsModules: false })
  if (has('go.mod')) out.push({ id: 'go-test', label: 'Pruebas Go', command: 'go test ./...', needsModules: false })
  return out
}

const scriptsOf = (dir: string): string => {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as { scripts?: Record<string, string> }
    return JSON.stringify(Object.entries(pkg.scripts ?? {}).sort())
  } catch {
    return '[]'
  }
}
/** Un plan que reescribe los scripts de package.json haría que la app ejecutara comandos puestos por el modelo. */
export const scriptsChanged = (original: string, work: string): boolean => scriptsOf(original) !== scriptsOf(work)

