// Contenedor del paquete de conocimiento (Hito 6): ZIP estándar leído SIEMPRE en memoria (nunca se extrae a disco, así una ruta
// maliciosa no puede escribir nada) y cifrado opcional AES-256-GCM con clave derivada por scrypt. Solo primitivas de Node.
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto'
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib'

export const ZIP_LIMITS = { packageBytes: 40 * 1024 * 1024, entries: 200, entryBytes: 16 * 1024 * 1024, totalBytes: 64 * 1024 * 1024 }
/** Paquetes con archivos originales (Hito 16): mucho más grandes, con el contenido repartido en una entrada por archivo. */
export const PROJECT_ZIP_LIMITS: typeof ZIP_LIMITS = { packageBytes: 450 * 1024 * 1024, entries: 20_200, entryBytes: 50 * 1024 * 1024, totalBytes: 480 * 1024 * 1024 }
export const MIN_PASSPHRASE = 10

export class PackageError extends Error {}

export const sha256 = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex')

/** Nombre de entrada admitido: relativo, con «/», sin «.», «..», unidades ni caracteres de control. */
export const safeEntryName = (n: string): boolean =>
  n.length > 0 && n.length <= 200 && /^[A-Za-z0-9._\-/]+$/.test(n) && n.split('/').every((s) => s !== '' && s !== '.' && s !== '..')

export function writeZip(files: ReadonlyMap<string, Buffer>, tick?: (done: number, total: number) => void): Buffer {
  const parts: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  let done = 0
  for (const [name, data] of files) {
    tick?.(++done, files.size)
    if (!safeEntryName(name)) throw new PackageError(`Nombre de archivo no válido en el paquete: ${name}`)
    const nameBuf = Buffer.from(name, 'utf8')
    const packed = deflateRawSync(data)
    const crc = crc32(data)
    const head = Buffer.alloc(30)
    head.writeUInt32LE(0x04034b50, 0)
    head.writeUInt16LE(20, 4)
    head.writeUInt16LE(0x0800, 6)
    head.writeUInt16LE(8, 8)
    head.writeUInt32LE(0x00210000, 10) // fecha fija (1980-01-01): la fecha real está en el manifiesto
    head.writeUInt32LE(crc, 14)
    head.writeUInt32LE(packed.length, 18)
    head.writeUInt32LE(data.length, 22)
    head.writeUInt16LE(nameBuf.length, 26)
    const dir = Buffer.alloc(46)
    dir.writeUInt32LE(0x02014b50, 0)
    dir.writeUInt16LE(20, 4)
    head.copy(dir, 6, 4, 30)
    dir.writeUInt32LE(offset, 42)
    parts.push(head, nameBuf, packed)
    central.push(dir, nameBuf)
    offset += head.length + nameBuf.length + packed.length
  }
  const cd = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.size, 8)
  end.writeUInt16LE(files.size, 10)
  end.writeUInt32LE(cd.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...parts, cd, end])
}

/** Lee un ZIP validando todo antes de fiarse: tamaños, número de entradas, nombres, método, duplicados y CRC. */
export function readZip(buf: Buffer, limits: typeof ZIP_LIMITS = ZIP_LIMITS, tick?: (done: number, total: number) => void): Map<string, Buffer> {
  const bad = (why: string): never => {
    throw new PackageError(`Paquete dañado o no admitido: ${why}.`)
  }
  if (buf.length > limits.packageBytes) bad('supera el tamaño máximo')
  if (buf.length < 22) bad('está incompleto')
  let e = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) if (buf.readUInt32LE(i) === 0x06054b50) { e = i; break }
  if (e < 0) bad('no es un ZIP')
  const count = buf.readUInt16LE(e + 10)
  let at = buf.readUInt32LE(e + 16)
  if (count > limits.entries) bad('contiene demasiados archivos')
  const out = new Map<string, Buffer>()
  let total = 0
  for (let i = 0; i < count; i++) {
    tick?.(i + 1, count)
    if (at + 46 > buf.length || buf.readUInt32LE(at) !== 0x02014b50) bad('índice incorrecto')
    const flags = buf.readUInt16LE(at + 8)
    const method = buf.readUInt16LE(at + 10)
    const crc = buf.readUInt32LE(at + 16)
    const packedSize = buf.readUInt32LE(at + 20)
    const size = buf.readUInt32LE(at + 24)
    const nameLen = buf.readUInt16LE(at + 28)
    const local = buf.readUInt32LE(at + 42)
    const name = buf.toString('utf8', at + 46, at + 46 + nameLen)
    at += 46 + nameLen + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32)
    if (!safeEntryName(name)) bad('contiene una ruta no permitida')
    if (out.has(name)) bad('contiene archivos repetidos')
    if (flags & 1) bad('usa cifrado ZIP no admitido')
    if (method !== 0 && method !== 8) bad('usa una compresión no admitida')
    total += size
    if (size > limits.entryBytes || total > limits.totalBytes) bad('el contenido descomprimido es demasiado grande')
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) bad('entrada incorrecta')
    const from = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
    if (from + packedSize > buf.length) bad('está truncado')
    const packed = buf.subarray(from, from + packedSize)
    let data: Buffer
    try {
      // el límite de salida corta una «bomba» que declare un tamaño pequeño y descomprima mucho más
      data = method === 0 ? Buffer.from(packed) : inflateRawSync(packed, { maxOutputLength: Math.max(1, size) })
    } catch {
      data = bad('no se puede descomprimir')
    }
    if (data.length !== size || crc32(data) !== crc) bad('un archivo no coincide con su índice')
    out.set(name, data)
  }
  return out
}

const MAGIC = Buffer.from('NXKXENC1')
const KDF = { N: 1 << 15, r: 8, p: 1 }
const derive = (pass: string, salt: Buffer, k: typeof KDF): Buffer => scryptSync(pass.normalize('NFKC'), salt, 32, { ...k, maxmem: 256 * 1024 * 1024 })

export const isEncrypted = (buf: Buffer): boolean => buf.length > MAGIC.length && buf.subarray(0, MAGIC.length).equals(MAGIC)

export function encrypt(data: Buffer, passphrase: string): Buffer {
  if (passphrase.length < MIN_PASSPHRASE) throw new PackageError(`La contraseña debe tener al menos ${MIN_PASSPHRASE} caracteres.`)
  const salt = randomBytes(16)
  const iv = randomBytes(12)
  const header = Buffer.from(JSON.stringify({ cipher: 'aes-256-gcm', kdf: 'scrypt', ...KDF, salt: salt.toString('base64'), iv: iv.toString('base64') }))
  const len = Buffer.alloc(4)
  len.writeUInt32LE(header.length)
  const prefix = Buffer.concat([MAGIC, len, header])
  const c = createCipheriv('aes-256-gcm', derive(passphrase, salt, KDF), iv)
  c.setAAD(prefix)
  return Buffer.concat([prefix, c.update(data), c.final(), c.getAuthTag()])
}

export function decrypt(buf: Buffer, passphrase: string): Buffer {
  const bad = (): never => {
    throw new PackageError('No se pudo descifrar: contraseña incorrecta o paquete modificado.')
  }
  if (!isEncrypted(buf) || buf.length > PROJECT_ZIP_LIMITS.packageBytes + 4096 || buf.length < 12 + 16) bad()
  const len = buf.readUInt32LE(MAGIC.length)
  if (len > 1024 || 12 + len + 16 > buf.length) bad()
  try {
    const h = JSON.parse(buf.toString('utf8', 12, 12 + len)) as { N: number; r: number; p: number; salt: string; iv: string }
    // parámetros acotados: un archivo hostil no puede pedir una derivación que agote la memoria
    if (!(h.N >= 1 << 14 && h.N <= 1 << 17 && (h.N & (h.N - 1)) === 0 && h.r === 8 && h.p === 1)) bad()
    const d = createDecipheriv('aes-256-gcm', derive(passphrase, Buffer.from(h.salt, 'base64'), h), Buffer.from(h.iv, 'base64'))
    d.setAAD(buf.subarray(0, 12 + len))
    d.setAuthTag(buf.subarray(buf.length - 16))
    return Buffer.concat([d.update(buf.subarray(12 + len, buf.length - 16)), d.final()])
  } catch {
    return bad()
  }
}
