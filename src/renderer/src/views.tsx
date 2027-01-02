import { lazy, type ComponentType } from 'react'
// Las vistas pesadas se cargan al abrirlas (App.tsx las envuelve en Suspense): el arranque solo carga lo imprescindible.
import { Board } from './components/tasks/Board'
import { Dashboard } from './components/home/Dashboard'
const GuideView = lazy(() => import('./components/layout/GuideView').then((m) => ({ default: m.GuideView })))
import { Groups } from './components/tasks/Groups'
const History = lazy(() => import('./components/tasks/History').then((m) => ({ default: m.History })))
const Hours = lazy(() => import('./components/hours/Hours').then((m) => ({ default: m.Hours })))
const LearnView = lazy(() => import('./components/notes/LearnView').then((m) => ({ default: m.LearnView })))
const MeetingsView = lazy(() => import('./components/notes/MeetingsView').then((m) => ({ default: m.MeetingsView })))
import { ModulesView } from './components/layout/ModulesView'
const ProjectsView = lazy(() => import('./components/assistant/NexuSections').then((m) => ({ default: m.ProjectsView })))
const BrainView = lazy(() => import('./components/assistant/NexuSections').then((m) => ({ default: m.BrainView })))
const PlansView = lazy(() => import('./components/assistant/NexuSections').then((m) => ({ default: m.PlansView })))
const NewsView = lazy(() => import('./components/memory/NewsView').then((m) => ({ default: m.NewsView })))
const AssistantView = lazy(() => import('./components/assistant/AssistantView').then((m) => ({ default: m.AssistantView })))
const MemoryView = lazy(() => import('./components/memory/MemoryView').then((m) => ({ default: m.MemoryView })))
const MusicView = lazy(() => import('./components/media/MusicView').then((m) => ({ default: m.MusicView })))
const NotesView = lazy(() => import('./components/notes/NotesView').then((m) => ({ default: m.NotesView })))
const RedmineView = lazy(() => import('./components/hours/RedmineView').then((m) => ({ default: m.RedmineView })))
const SettingsView = lazy(() => import('./components/settings/SettingsView').then((m) => ({ default: m.SettingsView })))
const SocialView = lazy(() => import('./components/plaza/SocialView').then((m) => ({ default: m.SocialView })))
const ArchitectureView = lazy(() => import('./components/git/ArchitectureView').then((m) => ({ default: m.ArchitectureView })))
const DiagramsView = lazy(() => import('./components/design/DiagramsView').then((m) => ({ default: m.DiagramsView })))
const TeamView = lazy(() => import('./components/team/TeamView').then((m) => ({ default: m.TeamView })))
const VideosView = lazy(() => import('./components/media/VideosView').then((m) => ({ default: m.VideosView })))
const FintocView = lazy(() => import('./components/fintoc/FintocView').then((m) => ({ default: m.FintocView })))
const Usage = lazy(() => import('./components/hours/Usage').then((m) => ({ default: m.Usage })))
const ApiClientView = lazy(() => import('./components/api/ApiClientView').then((m) => ({ default: m.ApiClientView })))
const WebView = lazy(() => import('./components/web/WebView').then((m) => ({ default: m.WebView })))
const WhatsAppView = lazy(() => import('./components/media/WhatsAppView').then((m) => ({ default: m.WhatsAppView })))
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
  memory: MemoryView,
  assistant: AssistantView,
  pi: ProjectsView,
  brain: BrainView,
  plans: PlansView,
  news: NewsView,
  web: WebView,
  api: ApiClientView,
  whatsapp: WhatsAppView,
  social: SocialView,
  fintoc: FintocView,
  groups: Groups,
  guide: GuideView,
  settings: SettingsView
}
