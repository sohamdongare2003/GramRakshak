import { lazy, Suspense } from 'react'
import { motion } from 'framer-motion'
import {
  Bell,
  ChevronRight,
  MapPinned,
  Menu,
  Newspaper,
  ShieldCheck,
  Siren,
} from 'lucide-react'
import { Link, Route, Routes } from 'react-router-dom'
import {
  mockFeatures,
  mockStats,
  mockWorkflow,
} from './data/mockData'
import { motionTokens } from './lib/motion'
import { useAppStore } from './store/useAppStore'

const LoginPage = lazy(() => import('./pages/LoginPage.jsx'))
const AdminPage = lazy(() => import('./pages/AdminPage.jsx'))
const CitizenPortal = lazy(() => import('./pages/CitizenPortal.jsx'))
const StaffDashboard = lazy(() => import('./pages/StaffDashboard.jsx'))
const LiveEmergencyPanel = lazy(() => import('./components/LiveEmergencyPanel.jsx'))
const LiveNewsSection = lazy(() => import('./components/LiveNewsSection.jsx'))

const featureIcons = {
  Siren,
  ShieldCheck,
  MapPinned,
}

function LandingPage() {
  const notifications = useAppStore((state) => state.notifications)
  const unreadCount = notifications.filter((item) => !item.read).length

  return (
    <div className="page-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">G</div>
          <div>
            <div className="brand-name">GramRakshak</div>
            <div className="brand-sub">ग्रामरक्षक</div>
          </div>
        </div>

        <nav className="nav-links">
          <Link to="/">Home</Link>
          <Link to="/login">Login</Link>
          <Link to="/admin">Admin</Link>
          <Link to="/dashboard">Dashboard</Link>
          <Link to="/citizen">Citizen</Link>
          <a href="#latest-news"><Newspaper size={15} /> News</a>
        </nav>

        <div className="topbar-actions">
          <button type="button" className="icon-pill" aria-label="Notifications">
            <Bell size={18} />
            {unreadCount > 0 && <span className="counter-badge">{unreadCount}</span>}
          </button>
          <button type="button" className="ghost-button" aria-label="Menu">
            <Menu size={18} />
          </button>
        </div>
      </header>

      <main>
        <section className="hero-section">
          <motion.div
            className="hero-copy"
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: motionTokens.duration.base / 1000, ease: 'easeOut' }}
          >
            <span className="eyebrow">Village safety before it becomes a crisis</span>
            <h1>Safer villages. Faster response. Better trust.</h1>
            <p>
              GramRakshak helps citizens report emergencies, track complaints, and coordinate responders in real time for a resilient rural community.
            </p>
            <div className="cta-row">
              <Link className="primary-button" to="/login">
                Report Emergency <ChevronRight size={18} />
              </Link>
              <Link className="secondary-button" to="/dashboard">
                Register Complaint
              </Link>
            </div>
            <div className="mini-metrics">
              <div>
                <strong>24/7</strong>
                <span>Monitoring</span>
              </div>
              <div>
                <strong>6 min</strong>
                <span>Avg alert</span>
              </div>
              <div>
                <strong>99.4%</strong>
                <span>Village coverage</span>
              </div>
            </div>
          </motion.div>

          <motion.div
            className="hero-visual"
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: motionTokens.duration.long / 1000, ease: 'easeOut' }}
          >
            <LiveEmergencyPanel />

            <div className="floating-card map-card">
              <div className="map-topline">
                <MapPinned size={18} />
                <span>Local map</span>
              </div>
              <div className="map-grid">
                <span className="map-dot one" />
                <span className="map-dot two" />
                <span className="map-dot three" />
                <span className="map-dot four" />
              </div>
            </div>
          </motion.div>
        </section>

        <section className="stats-grid">
          {mockStats.map((stat) => (
            <div key={stat.label} className="stat-card glass-card">
              <div className="stat-value">{stat.value}</div>
              <div className="stat-label">{stat.label}</div>
              <div className="stat-detail">{stat.detail}</div>
            </div>
          ))}
        </section>

        <section className="feature-block">
          <div className="section-heading">
            <span className="eyebrow">Why GramRakshak</span>
            <h2>Built for citizens, staff and field responders</h2>
          </div>
          <div className="feature-grid">
            {mockFeatures.map((feature) => {
              const Icon = featureIcons[feature.icon] ?? Siren
              return (
                <motion.div whileHover={{ y: -4 }} className="feature-card glass-card" key={feature.title}>
                  <Icon size={28} />
                  <h3>{feature.title}</h3>
                  <p>{feature.text}</p>
                </motion.div>
              )
            })}
          </div>
        </section>

        <section className="how-it-works">
          <div className="section-heading">
            <span className="eyebrow">How it works</span>
            <h2>Transparent civic response in three steps</h2>
          </div>
          <div className="timeline">
            {mockWorkflow.map((step, index) => (
              <div key={step} className="timeline-step">
                <div className="timeline-bullet">0{index + 1}</div>
                <p>{step}</p>
              </div>
            ))}
          </div>
        </section>

        <LiveNewsSection />
      </main>
    </div>
  )
}

function App() {
  return (
    <Suspense fallback={<div className="page-shell" role="status">Loading GramRakshak…</div>}>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/admin" element={<AdminPage />} />
        <Route path="/dashboard" element={<StaffDashboard />} />
        <Route path="/citizen" element={<CitizenPortal />} />
        <Route path="*" element={<LandingPage />} />
      </Routes>
    </Suspense>
  )
}

export default App
