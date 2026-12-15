import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router'
import { CharacterPage } from './pages/customer/CharacterPage'
import { BusinessPage } from './pages/customer/BusinessPage'
import { BoostsPage } from './pages/customer/business/BoostsPage'
import { ContentPage } from './pages/customer/business/ContentPage'
import { ContentRoutinePage } from './pages/customer/business/ContentRoutinePage'
import { HookPracticePage } from './pages/customer/business/HookPracticePage'
import { ModelingLibraryPage } from './pages/customer/business/ModelingLibraryPage'
import { ModelingPage } from './pages/customer/business/ModelingPage'
import { ResearchPage } from './pages/customer/business/research/ResearchPage'
import { CrmPage } from './pages/customer/business/CrmPage'
import { FinancePage } from './pages/customer/business/FinancePage'
import { ProfitPage } from './pages/customer/business/ProfitPage'
import { CoachChatPage } from './pages/customer/CoachChatPage'
import { CoachingPage } from './pages/customer/CoachingPage'
import { MyCalendarPage } from './pages/customer/MyCalendarPage'
import { CoachesPage } from './pages/customer/CoachesPage'
import { CommunityPage } from './pages/customer/CommunityPage'
import { CustomerLayout } from './pages/customer/CustomerLayout'
import { DiagnosisPage } from './pages/customer/DiagnosisPage'
import { DocsPage } from './pages/customer/learning/DocsPage'
import { NotebookPage } from './pages/customer/learning/NotebookPage'
import { FollowTasksPage, MeetingTaskOpener } from './pages/customer/FollowTasksPage'
import { TasksPage } from './pages/customer/TasksPage'
import { ReviewPage } from './pages/customer/ReviewPage'
import { LeaguePage } from './pages/customer/league/LeaguePage'
import { PlayerEditPage } from './pages/customer/league/PlayerEditPage'
import { PlayerPage } from './pages/customer/league/PlayerPage'
import { LearningPage } from './pages/customer/LearningPage'
import { LevelPage } from './pages/customer/LevelPage'
import { LibraryPage } from './pages/customer/LibraryPage'
import { MapPage } from './pages/customer/MapPage'
import { RewardsPage } from './pages/customer/RewardsPage'
import { TaskPage } from './pages/customer/TaskPage'
import { JoinPage } from './pages/JoinPage'
import { LoginPage } from './pages/LoginPage'
import { PasswordPage } from './pages/PasswordPage'
import { PrivacyPage } from './pages/PrivacyPage'
import { useFreshBuild } from './lib/freshBuild'

const RELOADED = 'admin-chunk-reload'

// The admin panel is a separate file: customers never download it.
const AdminApp = lazy(() =>
  import('./pages/admin/AdminApp').then(
    (m) => {
      sessionStorage.removeItem(RELOADED)
      return { default: m.AdminApp }
    },
    // After a deploy, a tab that was open asks for the old file name. One reload gets the new one.
    (err: unknown) => {
      if (sessionStorage.getItem(RELOADED)) throw err
      sessionStorage.setItem(RELOADED, '1')
      location.reload()
      return new Promise<never>(() => {})
    },
  ),
)

const PageLoader = () => (
  <div className="page-loader">
    <span className="spinner" />
  </div>
)

export default function App() {
  // A tab that was open during a deploy loads the new version at the next change of screen.
  useFreshBuild()

  return (
    <Routes>
      <Route path="/" element={<LoginPage />} />
      {/* "Bring a friend" landing page (no login). */}
      <Route path="/join/:code" element={<JoinPage />} />
      {/* After a temporary password: the customer chooses their own. */}
      <Route path="/password" element={<PasswordPage />} />
      {/* The public privacy policy (Google asks for it for the calendar link). */}
      <Route path="/privacy" element={<PrivacyPage />} />

      {/* Customer area: the game */}
      <Route element={<CustomerLayout />}>
        <Route path="/map" element={<MapPage />} />
        <Route path="/tasks" element={<TasksPage />} />
        <Route path="/focus" element={<FollowTasksPage />} />
        <Route path="/focus/:taskId" element={<FollowTasksPage />} />
        <Route path="/focus/meeting/:meetingId/:taskId" element={<MeetingTaskOpener />} />
        <Route path="/coaching" element={<CoachingPage />} />
        <Route path="/my-calendar" element={<MyCalendarPage />} />
        <Route path="/level/:chapterId" element={<LevelPage />} />
        <Route path="/level/:chapterId/task/:taskId" element={<TaskPage />} />
        <Route path="/reviews/:id" element={<ReviewPage />} />
        <Route path="/diagnosis" element={<DiagnosisPage />} />
        <Route path="/learning" element={<LearningPage />} />
        <Route path="/learning/notebook" element={<NotebookPage />} />
        <Route path="/learning/docs" element={<DocsPage />} />
        <Route path="/business" element={<BusinessPage />} />
        <Route path="/business/money" element={<FinancePage />} />
        <Route path="/business/money/profit" element={<ProfitPage />} />
        <Route path="/business/crm" element={<CrmPage />} />
        <Route path="/business/content" element={<ContentPage />} />
        <Route path="/business/content/modeling" element={<ModelingPage />} />
        <Route path="/business/content/modeling/library" element={<ModelingLibraryPage />} />
        <Route path="/business/content/hook-practice" element={<HookPracticePage />} />
        <Route path="/business/content/routine" element={<ContentRoutinePage />} />
        <Route path="/business/boosts" element={<BoostsPage />} />
        <Route path="/business/research" element={<ResearchPage />} />
        <Route path="/business/docs" element={<DocsPage area="business" />} />
        <Route path="/coach" element={<CoachesPage />} />
        <Route path="/coach/:id" element={<CoachChatPage />} />
        <Route path="/community" element={<CommunityPage />} />
        <Route path="/league" element={<LeaguePage />} />
        <Route path="/league/profile" element={<PlayerEditPage />} />
        <Route path="/players/:id" element={<PlayerPage />} />
        <Route path="/rewards" element={<RewardsPage />} />
        <Route path="/library" element={<LibraryPage />} />
        <Route path="/character" element={<CharacterPage />} />
      </Route>

      {/* Admin panel */}
      <Route
        path="/admin/*"
        element={
          <Suspense fallback={<PageLoader />}>
            <AdminApp />
          </Suspense>
        }
      />

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
