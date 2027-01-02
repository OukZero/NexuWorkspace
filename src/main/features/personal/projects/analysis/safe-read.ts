import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { normFolder } from '../../activity/exclusions'
import { LIMITS, preflight } from '../discovery-rules'
import type { FileKind } from '../discovery-rules'

/**
 * Lectura de un archivo del catálogo para analizarlo (F3.3.4 S1). NO autoriza: quien llama ya revalidó permiso, estado del repo y
 * exclusiones justo antes (ver `analysis-runner`). Aquí se validan ruta canónica y tipo, se lee con límite estricto y se comprueba
 * que lo leído es EXACTAMENTE lo que el catálogo registró (SHA-256). Si el hash difiere el contenido se descarta sin entregarse.
 */
export type ReadFail = 'excluded' | 'path' | 'type' | 'missing' | 'size' | 'binary' | 'changed' | 'stale' | 'error'
export type ReadResult = { ok: true; content: string; hash: string; kind: FileKind } | { ok: false; why: ReadFail }

const same = (a: string, b: string): boolean => normFolder(a) === normFolder(b)

export async function readVerified(
  root: string,
  rel: string,
  excludedRel: readonly string[],
  expectHash: string,
  maxBytes: number = LIMITS.maxHashBytes
): Promise<ReadResult> {
  // 1) elegibilidad actual por nombre/carpeta/exclusión/sensibles (las exclusiones pueden haber cambiado desde el descubrimiento)
  if (!expectHash) return { ok: false, why: 'stale' }
  const pre = preflight(rel, excludedRel)
  if (!pre.open) return { ok: false, why: 'excluded' }
  if (!rel || rel.includes('\0') || rel.split('/').some((s) => s === '' || s === '.' || s === '..') || path.isAbsolute(rel)) return { ok: false, why: 'path' }
  const abs = path.join(root, ...rel.split('/'))
  try {
    // 2) ruta canónica: la carpeta contenedora debe resolverse a sí misma (un enlace o «junction» que salga del repo no se sigue)
    const dirAbs = path.dirname(abs)
    const real = fs.realpathSync.native(dirAbs)
    if (!same(real, dirAbs)) return { ok: false, why: 'path' }
    // 3) tipo: archivo regular, sin enlace simbólico ni enlaces duros
    const lst = await fs.promises.lstat(abs)
    if (lst.isSymbolicLink() || !lst.isFile() || lst.nlink > 1) return { ok: false, why: 'type' }
    if (lst.size > maxBytes) return { ok: false, why: 'size' }
    const fh = await fs.promises.open(abs, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0))
    try {
      const st = await fh.stat()
      if (!st.isFile() || st.size !== lst.size || Math.floor(st.mtimeMs) !== Math.floor(lst.mtimeMs) || (lst.ino && st.ino && lst.ino !== st.ino)) return { ok: false, why: 'changed' }
      // 4) lectura acotada: nunca más de `maxBytes`, aunque el archivo crezca tras el fstat
      const chunks: Buffer[] = []
      const buf = Buffer.allocUnsafe(64 * 1024)
      let total = 0
      for (;;) {
        const { bytesRead } = await fh.read(buf, 0, buf.length, null)
        if (!bytesRead) break
        total += bytesRead
        if (total > maxBytes) return { ok: false, why: 'size' }
        if (total === bytesRead && buf.subarray(0, Math.min(bytesRead, 8192)).includes(0)) return { ok: false, why: 'binary' }
        chunks.push(Buffer.from(buf.subarray(0, bytesRead)))
      }
      if (total !== st.size) return { ok: false, why: 'changed' }
      const data = Buffer.concat(chunks, total)
      // 5) el hash se calcula sobre los bytes leídos AHORA y debe coincidir con el catálogo
      const hash = crypto.createHash('sha256').update(data).digest('hex')
      if (hash !== expectHash) return { ok: false, why: 'stale' }
      return { ok: true, content: data.toString('utf8'), hash, kind: pre.kind }
    } finally {
      await fh.close().catch(() => undefined)
    }
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    return { ok: false, why: code === 'ENOENT' || code === 'ENOTDIR' ? 'missing' : 'error' }
  }
}
