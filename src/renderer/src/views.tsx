import type { ComponentType } from 'react'
import { Board } from './components/Board'
import { Dashboard } from './components/Dashboard'
import { GuideView } from './components/GuideView'
import { Groups } from './components/Groups'
import { History } from './components/History'
import { Hours } from './components/Hours'
import { LearnView } from './components/LearnView'
import { MeetingsView } from './components/MeetingsView'
import { ModulesView } from './components/ModulesView'
import { MusicView } from './components/MusicView'
import { NotesView } from './components/NotesView'
import { RedmineView } from './components/RedmineView'
import { SettingsView } from './components/SettingsView'
import { SocialView } from './components/SocialView'
import { ArchitectureView } from './components/ArchitectureView'
import { DiagramsView } from './components/DiagramsView'
import { TeamView } from './components/TeamView'
import { VideosView } from './components/VideosView'
import { FintocView } from './components/FintocView'
import { Usage } from './components/Usage'
import { WebView } from './components/WebView'
import { WhatsAppView } from './components/WhatsAppView'
import { Workspace } from './components/Workspace'
import type { View } from './ui'

/**
 * Registro de vistas sin parámetros: para añadir una pantalla basta con una entrada aquí
 * (más su `View` en ui.tsx y su sitio en navDefs.ts). `chat` y `today` las compone App.tsx
 * porque dependen del estado de las pestañas.
 */
export const VIEWS: Partial<Record<View, ComponentType>> = {
  modules: ModulesView,
  board: Board,
  workspace: Workspace,
  hours: Hours,
  dashboard: Dashboard,
  usage: Usage,
  history: History,
  redmine: RedmineView,
  music: MusicView,
  notes: NotesView,
  meetings: MeetingsView,
  team: TeamView,
  videos: VideosView,
  arch: ArchitectureView,
  diagrams: DiagramsView,
  learn: LearnView,
  web: WebView,
  whatsapp: WhatsAppView,
  social: SocialView,
  fintoc: FintocView,
  groups: Groups,
  guide: GuideView,
  settings: SettingsView
}
