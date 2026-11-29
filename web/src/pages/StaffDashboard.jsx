import { useEffect, useState } from 'react'
import { BadgeCheck, Bell, FileText, LogOut, Map, ShieldCheck } from 'lucide-react'
import { onAuthStateChanged, signOut } from 'firebase/auth'
import { collection, doc, getDoc, limit, onSnapshot, orderBy, query, serverTimestamp, updateDoc, where, writeBatch } from 'firebase/firestore'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { auth } from '../config/firebase'
import { db } from '../config/firebaseFirestore'

const nextStatus = {
  SUBMITTED: { status: 'ACKNOWLEDGED', label: 'Acknowledge' },
  ACKNOWLEDGED: { status: 'IN_PROGRESS', label: 'Start work' },
  IN_PROGRESS: { status: 'RESOLVED', label: 'Mark resolved' },
}

function StaffDashboard() {
  const [user, setUser] = useState(null)
  const [authReady, setAuthReady] = useState(false)
  const [profileState, setProfileState] = useState(null)
  const [reportState, setReportState] = useState(null)
  const [profileFailure, setProfileFailure] = useState(null)
  const [reportFailure, setReportFailure] = useState(null)
  const [busyReport, setBusyReport] = useState('')
  const [memberState, setMemberState] = useState(null)
  const [memberFailure, setMemberFailure] = useState('')
  const [provisionForm, setProvisionForm] = useState({ targetUid: '', role: 'OFFICIAL', wardId: '' })
  const [isProvisioning, setIsProvisioning] = useState(false)
  const profile = profileState && profileState.uid === user?.uid ? profileState.profile : null
  const profileLoading = Boolean(user && profileState?.uid !== user.uid && profileFailure?.uid !== user.uid)
  const profileError = profileFailure && profileFailure.uid === user?.uid ? profileFailure.message : ''
  const isStaff = profile?.role === 'OFFICIAL' || profile?.role === 'ADMIN'
  const isAdmin = profile?.role === 'ADMIN'
  const villageId = profile?.villageId
  const reports = reportState && reportState.villageId === villageId ? reportState.reports : []
  const reportsLoading = Boolean(
    isStaff
    && reportState?.villageId !== villageId
    && reportFailure?.villageId !== villageId,
  )
  const reportsError = reportFailure && reportFailure.villageId === villageId ? reportFailure.message : ''
  const activeCount = reports.filter((report) => !['RESOLVED', 'REJECTED'].includes(report.status)).length
  const criticalCount = reports.filter((report) => report.priority === 'CRITICAL' && !['RESOLVED', 'REJECTED'].includes(report.status)).length

  useEffect(() => onAuthStateChanged(
    auth,
    (currentUser) => {
      setUser(currentUser)
      setProfileState((previous) => currentUser && previous?.uid === currentUser.uid ? previous : null)
      setProfileFailure((previous) => currentUser && previous?.uid === currentUser.uid ? previous : null)
      setAuthReady(true)
    },
    (error) => {
      setAuthReady(true)
      toast.error(error.message)
    },
  ), [])

  useEffect(() => {
    let active = true
    if (!user) {
      return undefined
    }

    getDoc(doc(db, 'users', user.uid))
      .then((snapshot) => {
        if (active) setProfileState({ uid: user.uid, profile: snapshot.exists() ? snapshot.data() : null })
      })
      .catch((error) => {
        if (active) setProfileFailure({ uid: user.uid, message: error.message })
      })

    return () => {
      active = false
    }
  }, [user])

  useEffect(() => {
    if (!isStaff || typeof villageId !== 'string') return undefined
    const villageReports = query(
      collection(db, 'reports'),
      where('villageId', '==', villageId),
      orderBy('createdAt', 'desc'),
      limit(50),
    )
    return onSnapshot(
      villageReports,
      (snapshot) => {
        setReportState({
          villageId,
          reports: snapshot.docs.map((document) => ({ ...document.data(), id: document.id })),
        })
        setReportFailure(null)
      },
      (error) => {
        setReportFailure({ villageId, message: error.message })
      },
    )
  }, [isStaff, villageId])

  useEffect(() => {
    if (!isAdmin || typeof villageId !== 'string') return undefined
    return onSnapshot(
      query(collection(db, 'users'), where('villageId', '==', villageId), limit(100)),
      (snapshot) => {
        const members = snapshot.docs.map((document) => ({ ...document.data(), uid: document.id }))
        setMemberState(members)
        setMemberFailure('')
        setProvisionForm((current) => ({
          ...current,
          targetUid: current.targetUid || members.find((member) => member.role === 'CITIZEN')?.uid || '',
        }))
      },
      (error) => setMemberFailure(error.message),
    )
  }, [isAdmin, villageId])

  const handleSignOut = async () => {
    try {
      await signOut(auth)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not sign out.')
    }
  }

  const handleStatusChange = async (report) => {
    const transition = nextStatus[report.status]
    if (!transition) return

    setBusyReport(report.id)
    try {
      const reportRef = doc(db, 'reports', report.id)
      const batch = writeBatch(db)
      const timestamp = serverTimestamp()
      batch.update(reportRef, {
        status: transition.status,
        updatedAt: timestamp,
        updatedBy: user.uid,
        ...(transition.status === 'RESOLVED' ? { resolvedAt: timestamp } : {}),
      })
      if (report.type === 'EMERGENCY') {
        const alertRef = doc(db, 'emergencyAlerts', report.id)
        const alertSnapshot = await getDoc(alertRef)
        if (alertSnapshot.exists()) {
          if (['RESOLVED', 'REJECTED'].includes(transition.status)) {
            batch.delete(alertRef)
          } else {
            batch.update(alertRef, { status: transition.status })
          }
        }
      }
      batch.set(doc(collection(reportRef, 'history')), {
        action: 'STATUS_CHANGED',
        fromStatus: report.status,
        toStatus: transition.status,
        actorId: user.uid,
        note: '',
        createdAt: timestamp,
      })
      batch.set(doc(collection(db, 'notifications')), {
        userId: report.createdBy,
        reportId: report.id,
        villageId,
        title: 'Report status updated',
        detail: `Your report is now ${transition.status.replaceAll('_', ' ').toLowerCase()}.`,
        read: false,
        createdAt: timestamp,
      })
      await batch.commit()
      toast.success(`Report marked ${transition.status.replaceAll('_', ' ').toLowerCase()}.`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not update report status.')
    } finally {
      setBusyReport('')
    }
  }

  const handleAssignToMe = async (report) => {
    setBusyReport(report.id)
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
        villageId,
        title: 'Report assigned to you',
        detail: report.description || 'A village report needs your attention.',
        read: false,
        createdAt: timestamp,
      })
      if (report.createdBy !== user.uid) {
        batch.set(doc(collection(db, 'notifications')), {
          userId: report.createdBy,
          reportId: report.id,
          villageId,
          title: 'A responder was assigned',
          detail: 'A village staff member is handling your report.',
          read: false,
          createdAt: timestamp,
        })
      }
      await batch.commit()
      toast.success('Report assigned to you.')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not assign report.')
    } finally {
      setBusyReport('')
    }
  }

  const handleProvisionUser = async (event) => {
    event.preventDefault()
    if (isProvisioning) return
    setIsProvisioning(true)
    try {
      const member = memberState?.find((candidate) => candidate.uid === provisionForm.targetUid)
      if (!member || member.role === 'ADMIN') {
        throw new Error('Choose a citizen or official account from your village.')
      }
      await updateDoc(doc(db, 'users', member.uid), {
        role: provisionForm.role,
        wardId: provisionForm.wardId.trim() || null,
        updatedAt: serverTimestamp(),
      })
      toast.success(`Account updated to ${provisionForm.role === 'OFFICIAL' ? 'official' : 'citizen'}.`)
      setProvisionForm((current) => ({ ...current, wardId: '' }))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not provision this account.')
    } finally {
      setIsProvisioning(false)
    }
  }

  return (
    <div className="dashboard-shell">
      <aside className="sidebar glass-card">
        <div className="brand">
          <div className="brand-mark">G</div>
          <div>
            <div className="brand-name">GramRakshak</div>
            <div className="brand-sub">Village staff</div>
          </div>
        </div>
        <nav className="sidebar-nav">
          <Link to="/dashboard" className="nav-item active"><BadgeCheck size={18} /> Overview</Link>
          <a href="#village-reports" className="nav-item"><FileText size={18} /> Reports</a>
          <a href="#village-reports" className="nav-item"><Map size={18} /> Village queue</a>
          {isAdmin && <a href="#provision-user" className="nav-item"><ShieldCheck size={18} /> Manage access</a>}
        </nav>
      </aside>

      <main className="dashboard-main">
        <header className="dashboard-header">
          <div>
            <span className="eyebrow">Village operations</span>
            <h2>{isAdmin ? 'Administrator console' : 'Staff response queue'}</h2>
          </div>
          <div className="header-actions">
            {user && <span className="staff-identity">{user.phoneNumber || user.uid}</span>}
            <button type="button" className="ghost-button" onClick={handleSignOut}>
              <LogOut size={16} /> Sign out
            </button>
          </div>
        </header>

        {!authReady || profileLoading ? (
          <section className="glass-card panel-card" role="status">Checking staff access…</section>
        ) : !user ? (
          <section className="glass-card panel-card empty-state">
            <p>Sign in with a village staff account to access reports and operations.</p>
            <Link className="secondary-button" to="/login">Sign in</Link>
          </section>
        ) : !isStaff ? (
          <section className="glass-card panel-card empty-state" role="alert">
            <p>{profileError || 'This account does not have staff access. Contact your village administrator if you need access.'}</p>
            <Link className="secondary-button" to="/citizen">Go to citizen portal</Link>
          </section>
        ) : (
          <>
            <section className="card-grid">
              <div className="metric-card danger"><span>Critical open reports</span><strong>{criticalCount}</strong></div>
              <div className="metric-card warning"><span>Active reports</span><strong>{activeCount}</strong></div>
              <div className="metric-card success"><span>Reports in village queue</span><strong>{reports.length}</strong></div>
            </section>

            <section className="report-list glass-card" id="village-reports">
              <div className="panel-title-row">
                <div>
                  <span className="eyebrow">Village queue</span>
                  <h3>Recent reports</h3>
                </div>
                <span className="pill priority-pill success"><Bell size={13} /> Live</span>
              </div>
              {!reportsLoading && reportsError ? (
                <p className="error-copy" role="alert">Could not load reports: {reportsError}</p>
              ) : reportsLoading ? (
                <p className="muted-copy">Loading village reports…</p>
              ) : reports.length === 0 ? (
                <p className="muted-copy">No reports are currently available in your village queue.</p>
              ) : (
                <div className="staff-report-list">
                  {reports.map((report) => {
                    const transition = nextStatus[report.status]
                    const isBusy = busyReport === report.id
                    return (
                      <article className="staff-report-card" key={report.id}>
                        <div className="staff-report-content">
                          <div className="staff-report-heading">
                            <span className={`pill priority-pill ${report.priority === 'CRITICAL' || report.priority === 'HIGH' ? 'danger' : ''}`}>
                              {report.priority || 'MEDIUM'}
                            </span>
                            <span className="mini-status">{String(report.status || 'SUBMITTED').replaceAll('_', ' ')}</span>
                            <span className="staff-report-type">{report.type || 'REPORT'} · {report.category || 'OTHER'}</span>
                          </div>
                          <h4>{report.description || 'Report details unavailable'}</h4>
                          <p className="muted-copy">{report.addressText || 'Location not provided'}</p>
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
                          <small className="staff-report-meta">
                            Submitted {report.createdAt?.toDate?.().toLocaleString() || 'date unavailable'}
                            {report.assignedTo ? ` · Assigned to ${report.assignedTo === user.uid ? 'you' : report.assignedTo}` : ' · Unassigned'}
                          </small>
                        </div>
                        <div className="staff-report-actions">
                          {report.assignedTo !== user.uid && (
                            <button
                              type="button"
                              className="secondary-button"
                              disabled={isBusy}
                              onClick={() => handleAssignToMe(report)}
                            >
                              {isBusy ? 'Updating…' : 'Assign to me'}
                            </button>
                          )}
                          {transition && (
                            <button
                              type="button"
                              className="primary-button"
                              disabled={isBusy}
                              onClick={() => handleStatusChange(report)}
                            >
                              {isBusy ? 'Updating…' : transition.label}
                            </button>
                          )}
                        </div>
                      </article>
                    )
                  })}
                </div>
              )}
            </section>

            {isAdmin && (
              <section className="complaint-form-card glass-card" id="provision-user">
                <span className="eyebrow">Administrator</span>
                <h2>Manage village access</h2>
                <p className="muted-copy provision-explanation">
                  Citizens must create an account and join this village first. Only an administrator can grant or remove official access.
                </p>
                <form className="complaint-form" onSubmit={handleProvisionUser}>
                  {memberFailure && <p className="error-copy" role="alert">Could not load village accounts: {memberFailure}</p>}
                  <label className="form-label" htmlFor="member-account">Village account</label>
                  <select
                    className="form-input"
                    id="member-account"
                    value={provisionForm.targetUid}
                    onChange={(event) => setProvisionForm((current) => ({ ...current, targetUid: event.target.value }))}
                    required
                    disabled={!memberState}
                  >
                    <option value="" disabled>Select an account</option>
                    {(memberState ?? [])
                      .filter((member) => member.uid !== user.uid && member.role !== 'ADMIN')
                      .map((member) => (
                        <option key={member.uid} value={member.uid}>
                          {member.name || member.email || member.phone || member.uid} ({member.role})
                        </option>
                      ))}
                  </select>
                  <label className="form-label" htmlFor="member-role">Village role</label>
                  <select
                    className="form-input"
                    id="member-role"
                    value={provisionForm.role}
                    onChange={(event) => setProvisionForm((current) => ({ ...current, role: event.target.value }))}
                  >
                    <option value="CITIZEN">Citizen</option>
                    <option value="OFFICIAL">Official</option>
                  </select>
                  <label className="form-label" htmlFor="member-ward">Ward ID (optional)</label>
                  <input
                    className="form-input"
                    id="member-ward"
                    maxLength={100}
                    value={provisionForm.wardId}
                    onChange={(event) => setProvisionForm((current) => ({ ...current, wardId: event.target.value }))}
                  />
                  <button type="submit" className="primary-button wide" disabled={isProvisioning}>
                    {isProvisioning ? 'Updating…' : 'Update account role'}
                  </button>
                </form>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  )
}

export default StaffDashboard
