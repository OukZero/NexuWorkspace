import type { ReactNode } from 'react'

const Svg = ({ children, fill }: { children: ReactNode; fill?: boolean }): ReactNode => (
  <svg
    viewBox="0 0 24 24"
    width="18"
    height="18"
    fill={fill ? 'currentColor' : 'none'}
    stroke={fill ? 'none' : 'currentColor'}
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    {children}
  </svg>
)

export const IconSend = (): ReactNode => (
  <Svg>
    <path d="M22 2L11 13" />
    <path d="M22 2l-7 20-4-9-9-4 20-7z" />
  </Svg>
)

export const IconStop = (): ReactNode => (
  <Svg fill>
    <rect x="6" y="6" width="12" height="12" rx="2.5" />
  </Svg>
)

const S16 = ({ children }: { children: ReactNode }): ReactNode => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
    {children}
  </svg>
)
export const IconImage = (): ReactNode => (<S16><rect x="3" y="4" width="18" height="16" rx="3" /><circle cx="9" cy="10" r="1.6" /><path d="M21 16l-5-5-8 9" /></S16>)
export const IconMic = (): ReactNode => (<S16><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></S16>)
export const IconSmile = (): ReactNode => (<S16><circle cx="12" cy="12" r="9" /><path d="M8 14s1.5 2 4 2 4-2 4-2M9 9.5h.01M15 9.5h.01" /></S16>)
export const IconBell = (): ReactNode => (<S16><path d="M6 9a6 6 0 0 1 12 0c0 6 2 7 2 7H4s2-1 2-7M10 20a2 2 0 0 0 4 0" /></S16>)
export const IconBellOff = (): ReactNode => (<S16><path d="M6 9a6 6 0 0 1 9-5M18 9c0 3 .5 5 1 6M4 16s2-1 2-7M10 20a2 2 0 0 0 4 0M3 3l18 18" /></S16>)
export const IconCam = (): ReactNode => (<S16><rect x="3" y="6" width="13" height="12" rx="3" /><path d="M16 10l5-3v10l-5-3" /></S16>)
export const IconCamOff = (): ReactNode => (<S16><path d="M16 10l5-3v10l-5-3M10 6H6a3 3 0 0 0-3 3v6a3 3 0 0 0 3 3h7a3 3 0 0 0 3-3v-1M3 3l18 18" /></S16>)
export const IconMicOff = (): ReactNode => (<S16><path d="M9 9v2a3 3 0 0 0 5 2M15 9V6a3 3 0 0 0-6-.5M5 11a7 7 0 0 0 11 5.7M19 11a7 7 0 0 1-.4 2.3M12 18v3M3 3l18 18" /></S16>)
export const IconGear = (): ReactNode => (<S16><circle cx="12" cy="12" r="3" /><path d="M19 12a7 7 0 0 0-.1-1.3l2-1.5-2-3.4-2.3.9a7 7 0 0 0-2.2-1.3L14 3h-4l-.4 2.4a7 7 0 0 0-2.2 1.3l-2.3-.9-2 3.4 2 1.5a7 7 0 0 0 0 2.6l-2 1.5 2 3.4 2.3-.9a7 7 0 0 0 2.2 1.3L10 21h4l.4-2.4a7 7 0 0 0 2.2-1.3l2.3.9 2-3.4-2-1.5c.1-.4.1-.9.1-1.3z" /></S16>)
export const IconPlus = (): ReactNode => (<S16><path d="M12 5v14M5 12h14" /></S16>)
export const IconMinus = (): ReactNode => (<S16><path d="M5 12h14" /></S16>)
export const IconFit = (): ReactNode => (<S16><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></S16>)
export const IconHelp = (): ReactNode => (<S16><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M12 17h.01" /></S16>)
export const IconDockBottom = (): ReactNode => (<S16><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M3 14h18" /></S16>)
export const IconDockSide = (): ReactNode => (<S16><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M15 4v16" /></S16>)
export const IconChevron = (): ReactNode => (<S16><path d="M6 9l6 6 6-6" /></S16>)
export const IconChat = (): ReactNode => (<S16><path d="M4 5h16v11H9l-5 4z" /></S16>)
export const IconX = (): ReactNode => (<S16><path d="M6 6l12 12M18 6L6 18" /></S16>)
export const IconBulb = (): ReactNode => (<S16><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z" /></S16>)
export const IconCheck = (): ReactNode => (<S16><path d="M5 12.5l4.5 4.5L19 7" /></S16>)
export const IconPencil = (): ReactNode => (<S16><path d="M4 20l1-4L16 5l3 3L8 19z" /></S16>)
export const IconUndo = (): ReactNode => (<S16><path d="M9 14L4 9l5-5M4 9h9a7 7 0 0 1 0 14h-2" /></S16>)
export const IconUser = (): ReactNode => (<S16><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></S16>)

export const IconSliders = (): ReactNode => (<S16><path d="M4 7h10M18 7h2M4 17h2M10 17h10M14 4v6M6 14v6" /></S16>)
