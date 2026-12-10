import { contextBridge, ipcRenderer } from 'electron'
import type { Api, AuthStatus, SocialBattle, SocialBoard, SocialEmote, SocialLayout, SocialRtc, SocialMove, SocialPeer, SocialSay, TeamProgress, VideoProgress, DB, IpcChannels, UpdateState, Unsubscribe } from '../shared/types'

type Reply<T> = { ok: true; data: T } | { ok: false; error: string }

const on = <T>(channel: string, cb: (payload: T) => void): Unsubscribe => {
  const handler = (_e: Electron.IpcRendererEvent, payload: T): void => cb(payload)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

const api: Api = {
  async call<K extends keyof IpcChannels>(name: K, ...args: IpcChannels[K]['args']) {
    const r = (await ipcRenderer.invoke(name, ...args)) as Reply<IpcChannels[K]['ret']>
    if (!r.ok) throw new Error(r.error)
    return r.data
  },
  onState: (cb) => on<DB>('state', cb),
  onDelta: (cb) => on('chat:delta', cb),
  onPtyData: (cb) => on('pty:data', cb),
  onPtyExit: (cb) => on('pty:exit', cb),
  onQuickAdd: (cb) => on<void>('quickadd', () => cb()),
  onGoto: (cb) => on<string>('goto', cb),
  onUpdate: (cb) => on<UpdateState>('update', cb),
  onAuth: (cb) => on<AuthStatus>('auth', cb),
  onFullscreen: (cb) => on<boolean>('fullscreen', cb),
  onBadges: (cb) => on<Record<string, number>>('badges', cb),
  onTeamProgress: (cb) => on<TeamProgress>('team:progress', cb),
  onVideoProgress: (cb) => on<VideoProgress>('video:progress', cb),
  onSocialRoom: (cb) => on<SocialPeer[]>('social:room', cb),
  onSocialSay: (cb) => on<SocialSay>('social:say', cb),
  onSocialPos: (cb) => on<SocialMove>('social:pos', cb),
  onSocialEmote: (cb) => on<SocialEmote>('social:emote', cb),
  onSocialBoard: (cb) => on<SocialBoard>('social:board', cb),
  onSocialLayout: (cb) => on<SocialLayout>('social:layout', cb),
  onSocialRtc: (cb) => on<SocialRtc>('social:rtc', cb),
  onSocialBattle: (cb) => on<SocialBattle>('social:battle', cb)
}

contextBridge.exposeInMainWorld('api', api)
