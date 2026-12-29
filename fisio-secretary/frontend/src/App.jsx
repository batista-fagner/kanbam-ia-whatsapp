import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider, useAuth } from './context/AuthContext'
import LoginPage from './pages/LoginPage'
import KanbanPage from './pages/KanbanPage'
import InboxPage from './pages/InboxPage'
import BulkMessagePage from './pages/BulkMessagePage'
import SettingsPage from './pages/SettingsPage'
import MediaPage from './pages/MediaPage'
import AgendaEntry from './pages/AgendaEntry'
import DeletedLeadsPage from './pages/DeletedLeadsPage'
import DashboardPage from './pages/DashboardPage'
import AlertRulesPage from './pages/AlertRulesPage'
import AdminPage from './pages/AdminPage'
import AdminPromptsPage from './pages/AdminPromptsPage'
import AdminChangelogPage from './pages/AdminChangelogPage'
import OnboardingPage from './pages/OnboardingPage'
import PublicFormPage from './pages/PublicFormPage'
import MonitoringPage from './pages/MonitoringPage'
import SalesReportPage from './pages/SalesReportPage'
import SalesPromptPage from './pages/SalesPromptPage'
import GroupReportsPage from './pages/GroupReportsPage'
import SalesSignalsPage from './pages/SalesSignalsPage'
import TemplatesPage from './pages/TemplatesPage'
import AgentBuilderPage from './pages/AgentBuilderPage'
import ModulesTestPage from './pages/ModulesTestPage'
import ProfilePage from './pages/ProfilePage'
import CheckoutPage from './pages/CheckoutPage'
import CheckoutSuccessPage from './pages/CheckoutSuccessPage'
import PixRenewalPage from './pages/PixRenewalPage'
import FinanceiroWhatsappPage from './pages/FinanceiroWhatsappPage'
import PricesPage from './pages/PricesPage'
import InstagramPage from './pages/InstagramPage'
import Layout from './components/Layout'

function Routing() {
  const { isAuthenticated, loading, logout } = useAuth()

  // Enquanto valida o token salvo (refresh), evita piscar a tela de login.
  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <p className="text-gray-400 text-sm">Carregando...</p>
      </div>
    )
  }

  return (
    <Routes>
      {/* Rotas públicas (checkout) — fora do guard de autenticação */}
      <Route path="/checkout" element={<CheckoutPage />} />
      <Route path="/checkout/success" element={<CheckoutSuccessPage />} />
      <Route path="/pix/:txid" element={<PixRenewalPage />} />
      <Route path="/f/:token" element={<PublicFormPage />} />
      <Route
        path="/login"
        element={isAuthenticated ? <Navigate to="/" replace /> : <LoginPage />}
      />
      <Route
        element={isAuthenticated ? <Layout onLogout={logout} /> : <Navigate to="/login" replace />}
      >
        <Route path="/" element={<KanbanPage />} />
        <Route path="/inbox" element={<InboxPage />} />
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/calendar" element={<AgendaEntry />} />
        <Route path="/deleted-leads" element={<DeletedLeadsPage />} />
        <Route path="/mass-message" element={<BulkMessagePage />} />
        <Route path="/media" element={<MediaPage />} />
        <Route path="/prices" element={<PricesPage />} />
        <Route path="/instagram" element={<InstagramPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/settings/prompt-vendas" element={<SalesPromptPage />} />
        <Route path="/admin" element={<AdminPage />} />
        <Route path="/admin/prompts" element={<AdminPromptsPage />} />
        <Route path="/admin/changelog" element={<AdminChangelogPage />} />
        <Route path="/admin/onboarding" element={<OnboardingPage />} />
        <Route path="/monitoring" element={<MonitoringPage />} />
        <Route path="/sales-report" element={<SalesReportPage />} />
        <Route path="/admin/group-reports" element={<GroupReportsPage />} />
        <Route path="/admin/sinais" element={<SalesSignalsPage />} />
        <Route path="/financeiro-whatsapp" element={<FinanceiroWhatsappPage />} />
        <Route path="/alert-rules" element={<AlertRulesPage />} />
        <Route path="/templates" element={<TemplatesPage />} />
        <Route path="/agents" element={<AgentBuilderPage />} />
        <Route path="/modules-test" element={<ModulesTestPage />} />
        <Route path="/profile" element={<ProfilePage />} />
      </Route>
    </Routes>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routing />
      </BrowserRouter>
    </AuthProvider>
  )
}
