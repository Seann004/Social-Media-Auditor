import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import Layout from './layouts/Layout'
import ProtectedRoute from './layouts/ProtectedRoute'
import RoleRoute from './layouts/RoleRoute'
import LoginPage from './features/auth/pages/LoginPage'
import RegisterPage from './features/auth/pages/RegisterPage'
import DashboardPage from './features/dashboard/pages/DashboardPage'
import ProjectsPage from './features/projects/pages/ProjectsPage'
import CreateProjectPage from './features/projects/pages/CreateProjectPage'
import AuditPage from './features/audits/pages/AuditPage'
import GuidelinesPage from './features/guidelines/pages/GuidelinesPage'
import GuidelineVersionsPage from './features/guidelineTracking/pages/GuidelineVersionsPage'
import ComparePage from './features/guidelineTracking/pages/ComparePage'
import ChecklistUpdatesPage from './features/guidelineTracking/pages/ChecklistUpdatesPage'
import ChecklistVersionsPage from './features/guidelineTracking/pages/ChecklistVersionsPage'
import WebsitesPage from './features/guidelineTracking/pages/WebsitesPage'
import ReportsPage from './features/reports/pages/ReportsPage'
import GeneratorPage from './features/generator/pages/GeneratorPage'

export default function App() {
  return (
    <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route path="/" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        
        <Route element={<ProtectedRoute />}>
          <Route element={<Layout />}>
            <Route path="/dashboard" element={<DashboardPage />} />
            
            <Route element={<RoleRoute allowedRoles={['admin']} />}>
              <Route path="/generator" element={<GeneratorPage />} />
            </Route>
            
            <Route element={<RoleRoute allowedRoles={['head_auditor', 'auditor']} />}>
              <Route path="/projects" element={<ProjectsPage />} />
              <Route path="/projects/:id" element={<AuditPage />} />
              <Route path="/reports" element={<ReportsPage />} />
            </Route>
            
            <Route element={<RoleRoute allowedRoles={['head_auditor']} />}>
              <Route path="/projects/new" element={<CreateProjectPage />} />
            </Route>

            <Route element={<RoleRoute allowedRoles={['head_auditor', 'admin']} />}>
              <Route path="/guidelines" element={<GuidelinesPage />} />
              <Route path="/guidelines/websites" element={<WebsitesPage />} />
              <Route path="/guidelines/:id/versions" element={<GuidelineVersionsPage />} />
              <Route path="/guidelines/:id/compare" element={<ComparePage />} />
              <Route path="/guidelines/:id/updates" element={<ChecklistUpdatesPage />} />
              <Route path="/guidelines/:id/checklist" element={<ChecklistVersionsPage />} />
            </Route>
          </Route>
        </Route>
        
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}
