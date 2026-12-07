import { Navigate, Route, Routes } from 'react-router'
import { AdminApp } from './pages/admin/AdminApp'
import { CharacterPage } from './pages/customer/CharacterPage'
import { BusinessPage } from './pages/customer/BusinessPage'
import { ContentPage } from './pages/customer/business/ContentPage'
import { CrmPage } from './pages/customer/business/CrmPage'
import { FinancePage } from './pages/customer/business/FinancePage'
import { CoachChatPage } from './pages/customer/CoachChatPage'
import { CoachingPage } from './pages/customer/CoachingPage'
import { CoachesPage } from './pages/customer/CoachesPage'
import { CommunityPage } from './pages/customer/CommunityPage'
import { CustomerLayout } from './pages/customer/CustomerLayout'
import { DiagnosisPage } from './pages/customer/DiagnosisPage'
import { DocsPage } from './pages/customer/learning/DocsPage'
import { NotebookPage } from './pages/customer/learning/NotebookPage'
import { FollowTasksPage } from './pages/customer/FollowTasksPage'
import { LearningPage } from './pages/customer/LearningPage'
import { LevelPage } from './pages/customer/LevelPage'
import { LibraryPage } from './pages/customer/LibraryPage'
import { MapPage } from './pages/customer/MapPage'
import { RewardsPage } from './pages/customer/RewardsPage'
import { TaskPage } from './pages/customer/TaskPage'
import { JoinPage } from './pages/JoinPage'
import { LoginPage } from './pages/LoginPage'
import { PasswordPage } from './pages/PasswordPage'

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<LoginPage />} />
      {/* "Bring a friend" landing page (no login). */}
      <Route path="/join/:code" element={<JoinPage />} />
      {/* After a temporary password: the customer chooses their own. */}
      <Route path="/password" element={<PasswordPage />} />

      {/* Customer area: the game */}
      <Route element={<CustomerLayout />}>
        <Route path="/map" element={<MapPage />} />
        <Route path="/focus" element={<FollowTasksPage />} />
        <Route path="/focus/:taskId" element={<FollowTasksPage />} />
        <Route path="/coaching" element={<CoachingPage />} />
        <Route path="/level/:chapterId" element={<LevelPage />} />
        <Route path="/level/:chapterId/task/:taskId" element={<TaskPage />} />
        <Route path="/diagnosis" element={<DiagnosisPage />} />
        <Route path="/learning" element={<LearningPage />} />
        <Route path="/learning/notebook" element={<NotebookPage />} />
        <Route path="/learning/docs" element={<DocsPage />} />
        <Route path="/business" element={<BusinessPage />} />
        <Route path="/business/money" element={<FinancePage />} />
        <Route path="/business/crm" element={<CrmPage />} />
        <Route path="/business/content" element={<ContentPage />} />
        <Route path="/business/docs" element={<DocsPage area="business" />} />
        <Route path="/coach" element={<CoachesPage />} />
        <Route path="/coach/:id" element={<CoachChatPage />} />
        <Route path="/community" element={<CommunityPage />} />
        <Route path="/rewards" element={<RewardsPage />} />
        <Route path="/library" element={<LibraryPage />} />
        <Route path="/character" element={<CharacterPage />} />
      </Route>

      {/* Admin panel */}
      <Route path="/admin/*" element={<AdminApp />} />

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
