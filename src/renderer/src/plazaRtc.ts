/** Voz, cámara y pantalla de la plaza: una conexión WebRTC por compañero (malla; vale para un equipo pequeño).
 *  La señalización viaja por el canal de Supabase a través del proceso principal. Quien tiene el id menor es
 *  quien abre y cierra la conexión, así los dos extremos nunca se pisan; las renegociaciones usan «perfect
 *  negotiation» para que activar la cámara a la vez que el otro no rompa nada. */

type Kind = 'mic' | 'cam' | 'screen'
type Signal = { desc?: RTCSessionDescriptionInit; cand?: RTCIceCandidateInit | null; bye?: true; screen?: string | null }

interface Conn {
  pc: RTCPeerConnection
  polite: boolean
  making: boolean
  ignore: boolean
  /** ambos están en la llamada de la sala: solo a ellos se les envía la pantalla */
  call: boolean
  senders: Partial<Record<Kind, RTCRtpSender>>
  streams: Map<string, MediaStream>
  screenId: string | null
}

export interface RemoteMedia {
  /** voz y cámara */
  main: MediaStream | null
  screen: MediaStream | null
  hasVideo: boolean
}

const ICE: RTCConfiguration = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }] }

export class PlazaRtc {
  private conns = new Map<string, Conn>()
  private local: Partial<Record<Kind, MediaStreamTrack>> = {}
  private localStream = new MediaStream()
  private screenStream: MediaStream | null = null
  private camMs: MediaStream | null = null

  constructor(
    private myId: string,
    private send: (to: string, data: Signal) => void,
    private onChange: () => void
  ) {}

  remote(id: string): RemoteMedia | null {
    const c = this.conns.get(id)
    if (!c) return null
    const screen = c.screenId ? (c.streams.get(c.screenId) ?? null) : null
    const main = [...c.streams.entries()].find(([sid]) => sid !== c.screenId)?.[1] ?? null
    return { main, screen, hasVideo: !!main?.getVideoTracks().some((t) => t.readyState === 'live' && !t.muted) }
  }

  /** Qué conexiones deben existir. Solo abre las que le tocan (id menor); las demás las abre el otro lado. */
  sync(wanted: Map<string, { call: boolean }>): void {
    for (const id of [...this.conns.keys()]) if (!wanted.has(id) && this.myId < id) this.close(id, true)
    for (const [id, w] of wanted) {
      let c = this.conns.get(id)
      if (!c && this.myId < id) c = this.open(id)
      if (c && c.call !== w.call) {
        c.call = w.call
        this.syncSenders(c)
      }
    }
  }

  /** Quien sale de la oficina deja de ser alcanzable: se cierra sin avisar. */
  prune(present: Set<string>): void {
    for (const id of [...this.conns.keys()]) if (!present.has(id)) this.close(id, false)
  }

  setTrack(kind: 'mic' | 'cam', track: MediaStreamTrack | null): void {
    const old = this.local[kind]
    if (old) {
      old.stop()
      this.localStream.removeTrack(old)
    }
    if (track) {
      this.local[kind] = track
      this.localStream.addTrack(track)
    } else delete this.local[kind]
    if (kind === 'cam') this.camMs = track ? new MediaStream([track]) : null
    for (const c of this.conns.values()) this.syncSenders(c)
  }

  setScreen(stream: MediaStream | null): void {
    this.screenStream?.getTracks().forEach((t) => t.stop())
    this.screenStream = stream
    const t = stream?.getVideoTracks()[0]
    if (t) this.local.screen = t
    else delete this.local.screen
    for (const [id, c] of this.conns) {
      this.syncSenders(c)
      this.send(id, { screen: stream && c.call ? stream.id : null })
    }
  }

  get screenLocal(): MediaStream | null {
    return this.screenStream
  }
  get camLocal(): MediaStream | null {
    return this.camMs
  }

  async signal(from: string, s: Signal): Promise<void> {
    if (s.bye) return this.close(from, false)
    let c = this.conns.get(from)
    // solo el lado de id mayor acepta ofertas de conexiones que no abrió
    if (!c && s.desc && this.myId > from) c = this.open(from)
    if (!c) return
    try {
      if ('screen' in s) {
        c.screenId = s.screen ?? null
        this.onChange()
      }
      if (s.desc) {
        const collision = s.desc.type === 'offer' && (c.making || c.pc.signalingState !== 'stable')
        c.ignore = !c.polite && collision
        if (c.ignore) return
        await c.pc.setRemoteDescription(s.desc)
        if (s.desc.type === 'offer') {
          await c.pc.setLocalDescription()
          this.send(from, { desc: c.pc.localDescription!.toJSON() })
        }
      } else if (s.cand !== undefined) {
        await c.pc.addIceCandidate(s.cand ?? undefined).catch((e) => {
          if (!c!.ignore) throw e
        })
      }
    } catch {
      /* una negociación fallida se reintentará con el siguiente cambio */
    }
  }

  closeAll(): void {
    for (const id of [...this.conns.keys()]) this.close(id, true)
    this.setTrack('mic', null)
    this.setTrack('cam', null)
    this.setScreen(null)
  }

  private open(id: string): Conn {
    const pc = new RTCPeerConnection(ICE)
    const c: Conn = { pc, polite: this.myId > id, making: false, ignore: false, call: false, senders: {}, streams: new Map(), screenId: null }
    this.conns.set(id, c)
    pc.onnegotiationneeded = async () => {
      try {
        c.making = true
        await pc.setLocalDescription()
        this.send(id, { desc: pc.localDescription!.toJSON() })
      } catch {
        /* se reintenta en el próximo cambio */
      } finally {
        c.making = false
      }
    }
    pc.onicecandidate = (e) => this.send(id, { cand: e.candidate ? e.candidate.toJSON() : null })
    pc.ontrack = (e) => {
      const st = e.streams[0]
      if (!st) return
      c.streams.set(st.id, st)
      const refresh = (): void => this.onChange()
      st.onremovetrack = refresh
      e.track.onmute = refresh
      e.track.onunmute = refresh
      e.track.onended = refresh
      this.onChange()
    }
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') pc.restartIce()
      this.onChange()
    }
    this.syncSenders(c)
    if (this.screenStream) this.send(id, { screen: c.call ? this.screenStream.id : null })
    return c
  }

  private syncSenders(c: Conn): void {
    const want: Record<Kind, MediaStreamTrack | undefined> = { mic: this.local.mic, cam: this.local.cam, screen: c.call ? this.local.screen : undefined }
    for (const k of ['mic', 'cam', 'screen'] as Kind[]) {
      const track = want[k]
      const s = c.senders[k]
      if (track && !s) c.senders[k] = c.pc.addTrack(track, k === 'screen' ? this.screenStream! : this.localStream)
      else if (track && s && s.track !== track) void s.replaceTrack(track)
      else if (!track && s) {
        try {
          c.pc.removeTrack(s)
        } catch {
          /* ya cerrada */
        }
        delete c.senders[k]
      }
    }
  }

  private close(id: string, notify: boolean): void {
    const c = this.conns.get(id)
    if (!c) return
    this.conns.delete(id)
    if (notify) this.send(id, { bye: true })
    c.pc.onicecandidate = null
    c.pc.onnegotiationneeded = null
    c.pc.close()
    this.onChange()
  }
}
