import type { ComponentType } from 'react'
import { Board } from './components/tasks/Board'
import { Dashboard } from './components/home/Dashboard'
import { GuideView } from './components/layout/GuideView'
import { Groups } from './components/tasks/Groups'
import { History } from './components/tasks/History'
import { Hours } from './components/hours/Hours'
import { LearnView } from './components/notes/LearnView'
import { MeetingsView } from './components/notes/MeetingsView'
import { ModulesView } from './components/layout/ModulesView'
import { MusicView } from './components/media/MusicView'
import { NotesView } from './components/notes/NotesView'
import { RedmineView } from './components/hours/RedmineView'
import { SettingsView } from './components/settings/SettingsView'
import { SocialView } from './components/plaza/SocialView'
import { ArchitectureView } from './components/git/ArchitectureView'
import { DiagramsView } from './components/design/DiagramsView'
import { TeamView } from './components/team/TeamView'
import { VideosView } from './components/media/VideosView'
import { FintocView } from './components/fintoc/FintocView'
import { Usage } from './components/hours/Usage'
import { WebView } from './components/web/WebView'
import { WhatsAppView } from './components/media/WhatsAppView'
import { Workspace } from './components/layout/Workspace'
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
