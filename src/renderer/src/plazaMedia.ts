/** Adjuntos del chat de la oficina: imágenes reducidas y notas de voz, siempre como data URL pequeño (el canal en tiempo real limita el tamaño). */
export const MAX_ATTACH = 180_000
export const MAX_VOICE_SECS = 30

/** Reduce una imagen a JPEG hasta que cabe en el límite. */
export async function imageToDataUrl(file: Blob): Promise<string> {
  const bmp = await createImageBitmap(file)
  let side = 1024
  for (let q = 0.75; ; ) {
    const k = Math.min(1, side / Math.max(bmp.width, bmp.height))
    const c = document.createElement('canvas')
    c.width = Math.max(1, Math.round(bmp.width * k))
    c.height = Math.max(1, Math.round(bmp.height * k))
    const g = c.getContext('2d')!
    g.fillStyle = '#fff' // los PNG con transparencia no se quedan negros
    g.fillRect(0, 0, c.width, c.height)
    g.drawImage(bmp, 0, 0, c.width, c.height)
    const url = c.toDataURL('image/jpeg', q)
    if (url.length <= MAX_ATTACH) return url
    if (q > 0.45) q -= 0.15
    else side = Math.round(side * 0.75)
    if (side < 160) throw new Error('La imagen es demasiado grande.')
  }
}

export function blobToDataUrl(b: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader()
    r.onload = () => res(String(r.result))
    r.onerror = () => rej(r.error)
    r.readAsDataURL(b)
  })
}

export interface Recording {
  /** termina y devuelve la nota (o null si se canceló) */
  stop: (send: boolean) => void
}

/** Graba una nota de voz con el micrófono elegido; se detiene sola a los 30 s. */
export async function recordVoice(deviceId: string | undefined, onDone: (r: { data: string; secs: number } | null) => void): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: deviceId ? { deviceId: { ideal: deviceId } } : true })
  const rec = new MediaRecorder(stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 24000 })
  const chunks: Blob[] = []
  const t0 = Date.now()
  let send = true
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data)
  rec.onstop = () => {
    stream.getTracks().forEach((t) => t.stop())
    clearTimeout(timer)
    if (!send || !chunks.length) return onDone(null)
    void blobToDataUrl(new Blob(chunks, { type: 'audio/webm' })).then((data) => onDone({ data, secs: Math.max(1, Math.round((Date.now() - t0) / 1000)) }))
  }
  const timer = setTimeout(() => rec.state !== 'inactive' && rec.stop(), MAX_VOICE_SECS * 1000)
  rec.start()
  return {
    stop: (s) => {
      send = s
      if (rec.state !== 'inactive') rec.stop()
    }
  }
}
