import { useEffect, useMemo, useState } from 'react'
import { BadgeCheck, ExternalLink, FileText, LogOut, MapPinned, Newspaper, Search, ShieldCheck } from 'lucide-react'
import { onAuthStateChanged, signInWithEmailAndPassword, signOut } from 'firebase/auth'
import { collection, doc, getDoc, limit, onSnapshot, orderBy, query, serverTimestamp, writeBatch } from 'firebase/firestore'
import { toast } from 'sonner'
import { auth } from '../config/firebase'
import { db } from '../config/firebaseFirestore'

const nextStatus = {
  SUBMITTED: { status: 'ACKNOWLEDGED', label: 'Acknowledge' },
  ACKNOWLEDGED: { status: 'IN_PROGRESS', label: 'Start work' },
  IN_PROGRESS: { status: 'RESOLVED', label: 'Mark resolved' },
}

function getTimestampMillis(value) {
  if (typeof value?.toMillis === 'function') return value.toMillis()
  if (value instanceof Date) return value.getTime()
  return 0
}

function AdminPage() {
  const [user, setUser] = useState(null)
  const [authReady, setAuthReady] = useState(false)
  const [profileState, setProfileState] = useState(null)
  const [accessError, setAccessError] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [reports, setReports] = useState(null)
  const [villages, setVillages] = useState(null)
  const [news, setNews] = useState(null)
  const [dataErrors, setDataErrors] = useState({})
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [searchText, setSearchText] = useState('')
  const [selectedReportId, setSelectedReportId] = useState('')
  const [busyReportId, setBusyReportId] = useState('')

  const profile = user && profileState?.uid === user.uid ? profileState.profile : null
  const profileLoading = Boolean(user && profileState?.uid !== user.uid)
  const isAdmin = profile?.role === 'ADMIN' && profile?.isBlocked === false
  const villageNames = useMemo(() => new Map(
    (villages ?? []).map((village) => [village.id, village.name || village.id]),
  ), [villages])

  const filteredReports = useMemo(() => {
    const search = searchText.trim().toLocaleLowerCase()
    return (reports ?? []).filter((report) => {
      if (statusFilter !== 'ALL' && report.status !== statusFilter) return false
      if (!search) return true
      const searchable = [
        report.id,
        report.description,
        report.category,
        report.type,
        report.status,
        report.addressText,
        villageNames.get(report.villageId),
        report.createdBy,
      ].filter(Boolean).join(' ').toLocaleLowerCase()
      return searchable.includes(search)
    })
  }, [reports, searchText, statusFilter, villageNames])

  const activeReports = (reports ?? []).filter((report) => !['RESOLVED', 'REJECTED'].includes(report.status))
  const criticalReports = (reports ?? []).filter((report) =>
    report.priority === 'CRITICAL' && !['RESOLVED', 'REJECTED'].includes(report.status),
  )
  const resolvedReports = (reports ?? []).filter((report) => report.status === 'RESOLVED')
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(
      auth,
      (currentUser) => {
        setUser(currentUser)
        setAuthReady(true)
        if (currentUser) setAccessError('')
      },
      (error) => {
        setAuthReady(true)
        setAccessError(error.message)
      },
    )
    return unsubscribe
  }, [])

  useEffect(() => {
    let active = true
    if (!user) return undefined
    getDoc(doc(db, 'users', user.uid))
      .then(async (snapshot) => {
        if (!active) return
        const account = snapshot.exists() ? snapshot.data() : null
        setProfileState({ uid: user.uid, profile: account })
        if (account?.role !== 'ADMIN' || account.isBlocked !== false) {
          setAccessError('This account does not have active administrator access.')
          await signOut(auth)
          return
        }
        setAccessError('')
      })
      .catch((error) => {
        if (active) {
          setProfileState({ uid: user.uid, profile: null })
          setAccessError(`Could not verify administrator access: ${error.message}`)
        }
      })

    return () => {
      active = false
    }
  }, [user])

  useEffect(() => {
    if (!isAdmin) {
      return undefined
    }

    const unsubscribeReports = onSnapshot(
      collection(db, 'reports'),
      (snapshot) => {
        const allReports = snapshot.docs
          .map((document) => ({ ...document.data(), id: document.id }))
          .sort((left, right) => getTimestampMillis(right.createdAt) - getTimestampMillis(left.createdAt))
        setReports(allReports)
        setDataErrors((current) => ({ ...current, reports: '' }))
      },
      (error) => {
        setReports([])
        setDataErrors((current) => ({ ...current, reports: error.message }))
      },
    )
    const unsubscribeVillages = onSnapshot(
      collection(db, 'villages'),
      (snapshot) => {
        setVillages(snapshot.docs.map((document) => ({ ...document.data(), id: document.id })))
        setDataErrors((current) => ({ ...current, villages: '' }))
      },
      (error) => {
        setVillages([])
        setDataErrors((current) => ({ ...current, villages: error.message }))
      },
    )
    const unsubscribeNews = onSnapshot(
      query(collection(db, 'news'), orderBy('publishedAt', 'desc'), limit(50)),
      (snapshot) => {
        const allNews = snapshot.docs
          .map((document) => ({ ...document.data(), id: document.id }))
        setNews(allNews)
        setDataErrors((current) => ({ ...current, news: '' }))
      },
      (error) => {
        setNews([])
        setDataErrors((current) => ({ ...current, news: error.message }))
      },
    )

    return () => {
      unsubscribeReports()
      unsubscribeVillages()
      unsubscribeNews()
    }
  }, [isAdmin])

  const signInWithEmail = async (event) => {
    event.preventDefault()
    if (!email.trim() || !password) {
      setAccessError('Enter the administrator email and password.')
      return
    }

    setIsSubmitting(true)
    setAccessError('')
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password)
    } catch (error) {
      const code = error?.code
      setAccessError(code === 'auth/invalid-credential' || code === 'auth/wrong-password'
        ? 'The administrator email or password is incorrect.'
        : error instanceof Error ? error.message : 'Could not sign in to the administrator account.')
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleSignOut = async () => {
    try {
      await signOut(auth)
      setPassword('')
      setReports(null)
      setVillages(null)
      setNews(null)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not sign out.')
    }
  }

  const updateReportStatus = async (report, status) => {
    if (!user || busyReportId) return
    setBusyReportId(report.id)
    try {
      const reportRef = doc(db, 'reports', report.id)
      const batch = writeBatch(db)
      const timestamp = serverTimestamp()
      batch.update(reportRef, {
        status,
        updatedAt: timestamp,
        updatedBy: user.uid,
        ...(status === 'RESOLVED' ? { resolvedAt: timestamp } : {}),
      })
      if (report.type === 'EMERGENCY') {
        const alertRef = doc(db, 'emergencyAlerts', report.id)
        const alertSnapshot = await getDoc(alertRef)
        if (alertSnapshot.exists()) {
          if (['RESOLVED', 'REJECTED'].includes(status)) {
            batch.delete(alertRef)
          } else {
            batch.update(alertRef, { status })
          }
        }
      }
      batch.set(doc(collection(reportRef, 'history')), {
        action: 'STATUS_CHANGED',
        fromStatus: report.status,
        toStatus: status,
        actorId: user.uid,
        note: '',
        createdAt: timestamp,
      })
      batch.set(doc(collection(db, 'notifications')), {
        userId: report.createdBy,
        reportId: report.id,
        villageId: report.villageId,
        title: 'Report status updated',
        detail: `Your report is now ${status.replaceAll('_', ' ').toLowerCase()}.`,
        read: false,
        createdAt: timestamp,
      })
      await batch.commit()
      toast.success(`Report marked ${status.replaceAll('_', ' ').toLowerCase()}.`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not update report status.')
    } finally {
      setBusyReportId('')
    }
  }

  const assignReportToSelf = async (report) => {
    if (!user || busyReportId || report.assignedTo === user.uid) return
    setBusyReportId(report.id)
    try {
      const reportRef = doc(db, 'reports', report.id)
      const batch = writeBatch(db)
      const timestamp = serverTimestamp()
      batch.update(reportRef, {
        assignedTo: user.uid,
        assignedBy: user.uid,
        assignedAt: timestamp,
        updatedAt: timestamp,
      })
      batch.set(doc(collection(reportRef, 'history')), {
        action: 'ASSIGNED',
        fromAssignee: report.assignedTo ?? null,
        toAssignee: user.uid,
        actorId: user.uid,
        createdAt: timestamp,
      })
      batch.set(doc(collection(db, 'notifications')), {
        userId: user.uid,
        reportId: report.id,
        villageId: report.villageId,
        title: 'Report assigned to you',
        detail: report.description || 'A village report needs your attention.',
        read: false,
        createdAt: timestamp,
      })
      if (report.createdBy !== user.uid) {
        batch.set(doc(collection(db, 'notifications')), {
          userId: report.createdBy,
          reportId: report.id,
          villageId: report.villageId,
          title: 'A responder was assigned',
          detail: 'An administrator is handling your report.',
          read: false,
          createdAt: timestamp,
        })
      }
      await batch.commit()
      toast.success('Report assigned to you.')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not assign report.')
    } finally {
      setBusyReportId('')
    }
  }

  if (!authReady || (user && profileLoading)) {
    return <main className="login-shell"><section className="auth-card glass-card" role="status">Checking administrator access…</section></main>
  }

  if (!isAdmin) {
    return (
      <main className="login-shell">
        <section className="auth-card glass-card">
          <span className="eyebrow">GramRakshak administration</span>
          <h1>Administrator login</h1>
          <p className="muted-copy">
            Sign in with the administrator email and password created in Firebase Authentication.
            The account must also have the ADMIN role in its protected profile.
          </p>
          {accessError && <p className="form-error" role="alert">{accessError}</p>}
          <form onSubmit={signInWithEmail}>
            <label className="form-label" htmlFor="admin-email">Administrator email</label>
            <input
              className="form-input"
              id="admin-email"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
            <label className="form-label" htmlFor="admin-password">Password</label>
            <input
              className="form-input"
              id="admin-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
            <button type="submit" className="primary-button wide" disabled={isSubmitting}>
              {isSubmitting ? 'Signing in…' : 'Administrator login'}
            </button>
          </form>
          <p className="muted-copy login-notice">
            Admin credentials are managed in Firebase Authentication. Ask the project owner to create an admin account and grant it the ADMIN role.
          </p>
        </section>
      </main>
    )
  }

  const isLoading = reports === null || villages === null

  return (
    <div className="dashboard-shell admin-dashboard-shell">
      <aside className="sidebar glass-card">
        <div className="brand">
          <div className="brand-mark">G</div>
          <div>
            <div className="brand-name">GramRakshak</div>
            <div className="brand-sub">Global administration</div>
          </div>
        </div>
        <nav className="sidebar-nav">
          <a href="#admin-overview" className="nav-item active"><BadgeCheck size={18} /> Overview</a>
          <a href="#admin-reports" className="nav-item"><FileText size={18} /> All reports</a>
          <a href="#admin-news" className="nav-item"><Newspaper size={18} /> News</a>
          <a href="#admin-villages" className="nav-item"><MapPinned size={18} /> Villages</a>
        </nav>
      </aside>

      <main className="dashboard-main">
        <header className="dashboard-header">
          <div>
            <span className="eyebrow">Global administration</span>
            <h2>All-village complaint overview</h2>
          </div>
          <div className="header-actions">
            <span className="staff-identity">{user?.email || user?.phoneNumber}</span>
            <button type="button" className="ghost-button" onClick={handleSignOut}>
              <LogOut size={16} /> Sign out
            </button>
          </div>
        </header>

        {Object.values(dataErrors).some(Boolean) && (
          <section className="glass-card panel-card" role="alert">
            <p className="error-copy">
              Could not load all administration data: {Object.values(dataErrors).filter(Boolean).join(' · ')}
            </p>
          </section>
        )}

        <section className="card-grid" id="admin-overview">
          <div className="metric-card danger"><span>Open critical reports</span><strong>{isLoading ? '…' : criticalReports.length}</strong></div>
          <div className="metric-card warning"><span>Open reports</span><strong>{isLoading ? '…' : activeReports.length}</strong></div>
          <div className="metric-card success"><span>All reports</span><strong>{isLoading ? '…' : reports.length}</strong></div>
          <div className="metric-card"><span>Villages</span><strong>{isLoading ? '…' : villages.length}</strong></div>
        </section>

        <section className="report-list glass-card admin-report-list" id="admin-reports">
          <div className="panel-title-row">
            <div>
              <span className="eyebrow">Live, all villages</span>
              <h3>Complaint analysis</h3>
            </div>
            <span className="pill priority-pill success"><ShieldCheck size={13} /> Admin only</span>
          </div>
          <div className="admin-report-filters">
            <label className="admin-search">
              <Search size={17} />
              <input
                type="search"
                aria-label="Search reports"
                placeholder="Search reports, village, category…"
                value={searchText}
                onChange={(event) => setSearchText(event.target.value)}
              />
            </label>
            <select
              className="form-input"
              aria-label="Filter reports by status"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
            >
              <option value="ALL">All statuses</option>
              <option value="SUBMITTED">Submitted</option>
              <option value="ACKNOWLEDGED">Acknowledged</option>
              <option value="IN_PROGRESS">In progress</option>
              <option value="RESOLVED">Resolved</option>
              <option value="REJECTED">Rejected</option>
            </select>
          </div>
          {isLoading ? (
            <p className="muted-copy">Loading all villages and reports…</p>
          ) : reports.length === 0 ? (
            <p className="muted-copy">No reports were found.</p>
          ) : filteredReports.length === 0 ? (
            <p className="muted-copy">No reports match your search and status filter.</p>
          ) : (
            <div className="admin-report-items">
              {filteredReports.map((report) => (
                <article className="admin-report-card" key={report.id}>
                  <button
                    type="button"
                    className="admin-report-summary"
                    aria-expanded={selectedReportId === report.id}
                    onClick={() => setSelectedReportId((current) => current === report.id ? '' : report.id)}
                  >
                    <span className={`pill priority-pill ${['CRITICAL', 'HIGH'].includes(report.priority) ? 'danger' : ''}`}>
                      {report.priority || 'MEDIUM'}
                    </span>
                    <span className="mini-status">{String(report.status || 'SUBMITTED').replaceAll('_', ' ')}</span>
                    <span className="admin-report-village">{villageNames.get(report.villageId) || report.villageId || 'Village unavailable'}</span>
                    <strong>{report.description || report.category || 'Village report'}</strong>
                    <small>{report.addressText || 'Address not provided'} · {report.createdAt?.toDate?.().toLocaleString() || 'Date unavailable'}</small>
                  </button>
                  {selectedReportId === report.id && (
                    <div className="admin-report-details">
                      <p><strong>Type/category:</strong> {report.type || '—'} / {report.category || '—'}</p>
                      <p><strong>Report ID:</strong> {report.id}</p>
                      <p><strong>Submitted by:</strong> {report.createdBy || 'Unavailable'}</p>
                      <p><strong>Assigned to:</strong> {report.assignedTo || 'Unassigned'}</p>
                      <p><strong>Village ID:</strong> {report.villageId || 'Unavailable'}</p>
                      {report.location?.lat != null && report.location?.lng != null && (
                        <p><strong>Coordinates:</strong> {report.location.lat}, {report.location.lng}</p>
                      )}
                      {report.mediaUrls?.map((imageUrl) => (
                        <a
                          className="report-photo-link"
                          href={imageUrl}
                          target="_blank"
                          rel="noreferrer"
                          key={imageUrl}
                        >
                          <img src={imageUrl} alt="Photo attached to this report" />
                          <span>View attached photo</span>
                        </a>
                      ))}
                      {!['RESOLVED', 'REJECTED'].includes(report.status) && (
                        <div className="admin-report-actions">
                          {report.assignedTo !== user.uid && (
                            <button
                              type="button"
                              className="secondary-button"
                              disabled={busyReportId !== ''}
                              onClick={() => assignReportToSelf(report)}
                            >
                              {busyReportId === report.id ? 'Updating…' : 'Assign to me'}
                            </button>
                          )}
                          {nextStatus[report.status] && (
                            <button
                              type="button"
                              className="primary-button"
                              disabled={busyReportId !== ''}
                              onClick={() => updateReportStatus(report, nextStatus[report.status].status)}
                            >
                              {busyReportId === report.id ? 'Updating…' : nextStatus[report.status].label}
                            </button>
                          )}
                          {report.status !== 'REJECTED' && (
                            <button
                              type="button"
                              className="secondary-button admin-reject-button"
                              disabled={busyReportId !== ''}
                              onClick={() => updateReportStatus(report, 'REJECTED')}
                            >
                              Reject report
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>

        <section className="glass-card panel-card admin-news-section" id="admin-news">
          <div className="panel-title-row">
            <div>
              <span className="eyebrow">Automatically updated</span>
              <h3>Official government news</h3>
            </div>
            <span className="pill priority-pill success"><Newspaper size={13} /> {news?.length ?? 0} posts</span>
          </div>
          <p className="muted-copy admin-news-intro">
            Headlines are synchronized from the Press Information Bureau of India about every 15 minutes and appear on the public homepage automatically.
          </p>
          {dataErrors.news && <p className="error-copy" role="alert">Could not load news: {dataErrors.news}</p>}
          {news === null ? (
            <p className="muted-copy">Loading official news…</p>
          ) : news.length === 0 ? (
            <p className="muted-copy">No official news has been synchronized yet. The feed will appear after the scheduled news sync runs.</p>
          ) : (
            <div className="admin-news-list">
              {news.map((item) => (
                <article className="admin-news-item" key={item.id}>
                  <div className="admin-news-item-copy">
                    <span className="pill priority-pill">{item.sourceName || 'Official news'}</span>
                    <h4>{item.title}</h4>
                    <p>{item.body}</p>
                    <small>{item.publishedAt?.toDate?.().toLocaleString() || 'Publication date unavailable'}</small>
                  </div>
                  {item.articleUrl && (
                    <a className="secondary-button admin-news-source-link" href={item.articleUrl} target="_blank" rel="noreferrer">
                      Read source <ExternalLink size={15} />
                    </a>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>

        <section className="glass-card panel-card admin-summary" id="admin-villages">
          <div className="panel-title-row">
            <div>
              <span className="eyebrow">Cross-village summary</span>
              <h3>Reports by village</h3>
            </div>
            <span className="muted-copy">{resolvedReports.length} resolved</span>
          </div>
          {isLoading ? (
            <p className="muted-copy">Loading village summary…</p>
          ) : villages.length === 0 ? (
            <p className="muted-copy">No villages were found.</p>
          ) : (
            <ul className="admin-village-list">
              {villages
                .map((village) => {
                  const villageReports = reports.filter((report) => report.villageId === village.id)
                  return {
                    id: village.id,
                    name: village.name || village.id,
                    total: villageReports.length,
                    open: villageReports.filter((report) => !['RESOLVED', 'REJECTED'].includes(report.status)).length,
                  }
                })
                .sort((left, right) => right.total - left.total)
                .map((village) => (
                  <li key={village.id}>
                    <span>{village.name}</span>
                    <span>{village.open} open · {village.total} total</span>
                  </li>
                ))}
            </ul>
          )}
        </section>
      </main>
    </div>
  )
}

export default AdminPage
