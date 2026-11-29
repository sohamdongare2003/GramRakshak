import { useEffect, useState } from 'react'
import { Bell, Camera, LoaderCircle, LogOut, MapPinned, Send, ShieldCheck, Siren, Sparkles, Trash2, X } from 'lucide-react'
import { onAuthStateChanged, signOut } from 'firebase/auth'
import { collection, doc, getDoc, limit, onSnapshot, orderBy, query, serverTimestamp, updateDoc, where, writeBatch } from 'firebase/firestore'
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage'
import { Circle, CircleMarker, MapContainer, TileLayer } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { auth } from '../config/firebase'
import { db } from '../config/firebaseFirestore'
import { storage } from '../config/firebaseStorage'

const MAX_IMAGE_SIZE = 5 * 1024 * 1024
const imageExtensions = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
}

function getTimestampMillis(value) {
  if (typeof value?.toMillis === 'function') return value.toMillis()
  if (value instanceof Date) return value.getTime()
  return 0
}

function CitizenPortal() {
  const [notificationState, setNotificationState] = useState(null)
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const [user, setUser] = useState(null)
  const [authReady, setAuthReady] = useState(false)
  const [reports, setReports] = useState([])
  const [loadedForUid, setLoadedForUid] = useState(null)
  const [reportFailure, setReportFailure] = useState(null)
  const [isFormOpen, setIsFormOpen] = useState(false)
  const [isEmergencyForm, setIsEmergencyForm] = useState(false)
  const [emergencyConfirmed, setEmergencyConfirmed] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [selectedImage, setSelectedImage] = useState(null)
  const [imagePreview, setImagePreview] = useState('')
  const [photoError, setPhotoError] = useState('')
  const [isLocating, setIsLocating] = useState(false)
  const [location, setLocation] = useState(null)
  const [trackedLocation, setTrackedLocation] = useState(null)
  const [locationError, setLocationError] = useState('')
  const [isLocationMapOpen, setIsLocationMapOpen] = useState(false)
  const [formError, setFormError] = useState('')
  const [form, setForm] = useState({ category: 'ROADS', description: '', addressText: '' })
  const notifications = notificationState && notificationState.uid === user?.uid ? notificationState.items : []
  const unread = notifications.filter((item) => !item.read).length
  const reportsLoading = !authReady || Boolean(user && loadedForUid !== user.uid)
  const reportsError = reportFailure && reportFailure.uid === user?.uid ? reportFailure.message : ''
  const notificationError = notificationState && notificationState.uid === user?.uid ? notificationState.error : ''

  useEffect(() => () => {
    if (imagePreview) URL.revokeObjectURL(imagePreview)
  }, [imagePreview])

  const selectImage = (image) => {
    setSelectedImage(image)
    setImagePreview(image ? URL.createObjectURL(image) : '')
  }

  useEffect(() => onAuthStateChanged(
    auth,
    (currentUser) => {
      setUser(currentUser)
      setAuthReady(true)
    },
    (error) => {
      setAuthReady(true)
      toast.error(error.message)
    },
  ), [])

  useEffect(() => {
    if (!authReady || !user) return undefined

    const reportsQuery = query(
      collection(db, 'reports'),
      where('createdBy', '==', user.uid),
    )

    return onSnapshot(
      reportsQuery,
      (snapshot) => {
        const recentReports = snapshot.docs
          .map((document) => ({ ...document.data(), id: document.id }))
          .sort((left, right) => getTimestampMillis(right.createdAt) - getTimestampMillis(left.createdAt))
          .slice(0, 10)
        setReports(recentReports)
        setLoadedForUid(user.uid)
        setReportFailure(null)
      },
      (error) => {
        setReportFailure({ uid: user.uid, message: error.message })
        setLoadedForUid(user.uid)
      },
    )
  }, [authReady, user])

  useEffect(() => {
    if (!authReady || !user) return undefined

    const userNotifications = query(
      collection(db, 'notifications'),
      where('userId', '==', user.uid),
      orderBy('createdAt', 'desc'),
      limit(10),
    )
    return onSnapshot(
      userNotifications,
      (snapshot) => {
        setNotificationState({
          uid: user.uid,
          items: snapshot.docs.map((document) => ({ ...document.data(), id: document.id })),
          error: '',
        })
      },
      (error) => {
        setNotificationState({ uid: user.uid, items: [], error: error.message })
      },
    )
  }, [authReady, user])

  const markNotificationRead = async (notification) => {
    if (notification.read) return
    try {
      await updateDoc(doc(db, 'notifications', notification.id), { read: true })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not mark notification as read.')
    }
  }

  const handleSignOut = async () => {
    try {
      await signOut(auth)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not sign out.')
    }
  }

  const captureLocation = ({ showMap = false, forReport = false } = {}) => {
    if (!navigator.geolocation) {
      setLocationError('This browser does not support device location. You can still enter the address manually.')
      return
    }

    setIsLocating(true)
    setLocationError('')
    let watchId
    let timeoutId
    let finished = false
    let bestPosition = null

    const finish = (error = null) => {
      if (finished) return
      finished = true
      window.clearTimeout(timeoutId)
      if (watchId !== undefined) navigator.geolocation.clearWatch(watchId)

      if (bestPosition) {
        const { latitude, longitude, accuracy } = bestPosition.coords
        const currentLocation = { lat: latitude, lng: longitude, accuracy }
        setTrackedLocation(currentLocation)
        if (forReport) setLocation(currentLocation)
        if (showMap) setIsLocationMapOpen(true)
        setLocationError(accuracy > 100
          ? `Location captured, but accuracy is approximate (about ${Math.round(accuracy)} meters). Check device location services and try again for a better fix.`
          : '')
      } else {
        setLocationError(error?.code === 1
          ? 'Location permission was denied. Allow location access in your browser or device settings, then try again.'
          : error?.code === 2
            ? 'Your device could not determine a location. Check that location services are enabled and try again.'
            : 'Getting your location timed out. Check your device location settings and try again.')
      }

      setIsLocating(false)
    }

    try {
      timeoutId = window.setTimeout(() => finish(), 30000)
      watchId = navigator.geolocation.watchPosition(
        (position) => {
          const { latitude, longitude, accuracy } = position.coords
          if (
            !Number.isFinite(latitude)
            || !Number.isFinite(longitude)
            || latitude < -90
            || latitude > 90
            || longitude < -180
            || longitude > 180
            || !Number.isFinite(accuracy)
          ) {
            return
          }

          if (!bestPosition || accuracy < bestPosition.coords.accuracy) {
            bestPosition = position
          }
          if (bestPosition.coords.accuracy <= 25) finish()
        },
        (error) => finish(error),
        { enableHighAccuracy: true, timeout: 30000, maximumAge: 0 },
      )
      if (finished) navigator.geolocation.clearWatch(watchId)
    } catch (error) {
      finish(error)
    }
  }

  const submitComplaint = async (event) => {
    event.preventDefault()
    if (!user || isSubmitting) return

    const description = form.description.trim()
    const addressText = form.addressText.trim()
    if (description.length < 10 || description.length > 1000) {
      setFormError('Describe the issue in 10 to 1,000 characters.')
      return
    }
    if (addressText.length < 3 || addressText.length > 200) {
      setFormError('Enter a nearby landmark or address in 3 to 200 characters.')
      return
    }
    if (isEmergencyForm && !emergencyConfirmed) {
      setFormError('Confirm that you want to send an emergency alert to village responders.')
      return
    }

    setIsSubmitting(true)
    setFormError('')
    let reportCreated = false
    try {
      const profile = await getDoc(doc(db, 'users', user.uid))
      if (!profile.exists()) {
        throw new Error('Your citizen profile is not set up yet. Sign in again to complete registration.')
      }
      if (profile.data().role !== 'CITIZEN' || profile.data().isBlocked !== false) {
        throw new Error('Your account is not currently allowed to submit reports. Contact your village administrator.')
      }
      const villageId = profile.data().villageId
      if (typeof villageId !== 'string' || villageId.length === 0) {
        throw new Error('Your citizen profile is missing its village assignment. Contact your village administrator.')
      }

      const reportRef = doc(collection(db, 'reports'))
      const batch = writeBatch(db)
      const createdAt = serverTimestamp()
      batch.set(reportRef, {
        villageId,
        wardId: profile.data().wardId ?? null,
        type: isEmergencyForm ? 'EMERGENCY' : 'COMPLAINT',
        category: form.category,
        description,
        location: location ? { lat: location.lat, lng: location.lng, accuracy: location.accuracy } : {},
        addressText,
        status: 'SUBMITTED',
        priority: isEmergencyForm ? 'CRITICAL' : 'MEDIUM',
        isAnonymous: false,
        createdBy: user.uid,
        assignedTo: null,
        isFlagged: false,
        flagReason: null,
        mediaUrls: [],
        createdAt,
      })
      if (isEmergencyForm) {
        batch.set(doc(db, 'emergencyAlerts', reportRef.id), {
          reportId: reportRef.id,
          category: form.category,
          status: 'SUBMITTED',
          createdAt,
        })
      }
      await batch.commit()
      reportCreated = true

      if (selectedImage) {
        const extension = imageExtensions[selectedImage.type]
        const imageRef = ref(storage, `reports/${villageId}/${reportRef.id}/evidence.${extension}`)
        const upload = await uploadBytes(imageRef, selectedImage, {
          contentType: selectedImage.type,
          customMetadata: { creatorUid: user.uid },
        })
        const imageUrl = await getDownloadURL(upload.ref)
        await updateDoc(reportRef, { mediaUrls: [imageUrl] })
      }

      setForm({ category: 'ROADS', description: '', addressText: '' })
      selectImage(null)
      setPhotoError('')
      setLocation(null)
      setEmergencyConfirmed(false)
      setIsEmergencyForm(false)
      setIsFormOpen(false)
      toast.success(isEmergencyForm
        ? 'Emergency alert sent to village responders.'
        : 'Complaint submitted. You can track updates in Recent reports.')
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not submit your complaint.'
      if (reportCreated) {
        setForm({ category: 'ROADS', description: '', addressText: '' })
        selectImage(null)
        setPhotoError('')
        setLocation(null)
        setEmergencyConfirmed(false)
        setIsEmergencyForm(false)
        setIsFormOpen(false)
        toast.error(`Your report was submitted, but its photo could not be attached: ${message}`)
      } else {
        setFormError(message)
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="citizen-shell">
      <header className="citizen-header">
        <div>
          <span className="eyebrow">Citizen portal</span>
          <h1>Report and track village issues</h1>
        </div>
        <div className="header-actions">
          {user && (
            <>
              <div className="notification-wrapper">
                <button
                  type="button"
                  className="icon-pill"
                  aria-label={`${unread} unread notifications`}
                  aria-expanded={notificationsOpen}
                  onClick={() => setNotificationsOpen((open) => !open)}
                >
                  <Bell size={18} />
                  {unread > 0 && <span className="counter-badge">{unread}</span>}
                </button>
                {notificationsOpen && (
                  <div className="notification-panel">
                    <h2>Notifications</h2>
                    {notificationError ? (
                      <p className="error-copy" role="alert">Could not load notifications: {notificationError}</p>
                    ) : notifications.length === 0 ? (
                      <p className="muted-copy">No notifications yet.</p>
                    ) : (
                      <ul>
                        {notifications.map((notification) => (
                          <li key={notification.id}>
                            <button
                              type="button"
                              className={`notification-item ${notification.read ? 'read' : 'unread'}`}
                              onClick={() => markNotificationRead(notification)}
                            >
                              <strong>{notification.title}</strong>
                              <span>{notification.detail}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
              <button type="button" className="ghost-button" onClick={handleSignOut}>
                <LogOut size={16} /> Sign out
              </button>
            </>
          )}
          <button
            type="button"
            className="primary-button action-sos"
            onClick={() => {
              setForm((current) => ({ ...current, category: 'MEDICAL' }))
              selectImage(null)
              setPhotoError('')
              setEmergencyConfirmed(false)
              setIsEmergencyForm(true)
              setFormError('')
              setIsFormOpen(true)
              document.getElementById('complaint-form-title')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
            }}
          >
            <Siren size={18} /> SOS Now
          </button>
        </div>
      </header>

      <section className="citizen-grid">
        <div className="glass-card citizen-card highlight-card">
          <div className="card-label-row">
            <Sparkles size={18} />
            <span>Quick actions</span>
          </div>
          <div className="quick-actions">
            <button
              type="button"
              className="secondary-button wide"
              onClick={() => {
                selectImage(null)
                setPhotoError('')
                setIsEmergencyForm(false)
                setEmergencyConfirmed(false)
                setFormError('')
                setIsFormOpen((open) => !open)
              }}
            >
              {isFormOpen ? 'Close complaint form' : 'New complaint'}
            </button>
            <button
              type="button"
              className="secondary-button wide"
              onClick={() => captureLocation({ showMap: true, forReport: true })}
              disabled={isLocating}
            >
              {isLocating ? <LoaderCircle className="spin" size={16} /> : <MapPinned size={16} />}
              {isLocating ? 'Finding your location…' : 'Track my location'}
            </button>
          </div>
        </div>

        <div className="glass-card citizen-card">
          <div className="card-label-row">
            <ShieldCheck size={18} />
            <span>Safety status</span>
          </div>
          <div className="status-badges">
            <span className="badge success">Healthy</span>
            <span className="badge warning">2 alerts</span>
          </div>
          <p className="muted-copy">Your village is currently monitoring 3 priority cases and 1 emergency escalation.</p>
        </div>
      </section>

      {isLocationMapOpen && trackedLocation && (
        <section className="location-map-card glass-card" aria-labelledby="location-map-title">
          <div className="panel-title-row">
            <div>
              <span className="eyebrow">Device location</span>
              <h2 id="location-map-title">Your current location</h2>
            </div>
            <button
              type="button"
              className="icon-pill"
              aria-label="Close location map"
              onClick={() => setIsLocationMapOpen(false)}
            >
              <X size={18} />
            </button>
          </div>
          <p className="muted-copy">
            Browser-reported accuracy: about {Math.round(trackedLocation.accuracy)} meters.
            This location will be included if you submit a report.
          </p>
          <div className="location-map">
            <MapContainer
              key={`${trackedLocation.lat},${trackedLocation.lng}`}
              center={[trackedLocation.lat, trackedLocation.lng]}
              zoom={16}
              scrollWheelZoom
            >
              <TileLayer
                attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              />
              <Circle
                center={[trackedLocation.lat, trackedLocation.lng]}
                radius={trackedLocation.accuracy}
                pathOptions={{ color: '#15803d', fillColor: '#22c55e', fillOpacity: 0.16 }}
              />
              <CircleMarker
                center={[trackedLocation.lat, trackedLocation.lng]}
                radius={8}
                pathOptions={{ color: '#ffffff', weight: 3, fillColor: '#15803d', fillOpacity: 1 }}
              />
            </MapContainer>
          </div>
          <p className="location-coordinates">
            {trackedLocation.lat.toFixed(6)}, {trackedLocation.lng.toFixed(6)}
          </p>
          {locationError && <p className="error-copy" role="alert">{locationError}</p>}
          <button
            type="button"
            className="secondary-button"
            onClick={() => captureLocation({ showMap: true, forReport: true })}
            disabled={isLocating}
          >
            {isLocating ? <LoaderCircle className="spin" size={16} /> : <MapPinned size={16} />}
            {isLocating ? 'Updating location…' : 'Update location'}
          </button>
        </section>
      )}

      {isFormOpen && (
        <section className="complaint-form-card glass-card" aria-labelledby="complaint-form-title">
          <div className="panel-title-row">
            <div>
              <span className={isEmergencyForm ? 'eyebrow emergency-eyebrow' : 'eyebrow'}>
                {isEmergencyForm ? 'Emergency alert' : 'New report'}
              </span>
              <h2 id="complaint-form-title">
                {isEmergencyForm ? 'Request urgent village response' : 'Tell us what needs attention'}
              </h2>
            </div>
            <button
              type="button"
              className="icon-pill"
              aria-label="Close complaint form"
              onClick={() => {
                setIsFormOpen(false)
                selectImage(null)
                setPhotoError('')
              }}
              disabled={isSubmitting}
            >
              <X size={18} />
            </button>
          </div>
          {!user ? (
            <div className="empty-state">
              <p>Sign in before submitting a complaint.</p>
              <Link className="secondary-button" to="/login">Sign in</Link>
            </div>
          ) : (
            <form className="complaint-form" onSubmit={submitComplaint}>
              <label className="form-label" htmlFor="complaint-category">Issue category</label>
              <select
                className="form-input"
                id="complaint-category"
                value={form.category}
                onChange={(event) => setForm((current) => ({ ...current, category: event.target.value }))}
              >
                {isEmergencyForm ? (
                  <>
                    <option value="MEDICAL">Medical emergency</option>
                    <option value="FIRE">Fire</option>
                    <option value="ROAD_ACCIDENT">Road accident</option>
                    <option value="PUBLIC_SAFETY">Immediate safety concern</option>
                    <option value="OTHER">Other emergency</option>
                  </>
                ) : (
                  <>
                    <option value="ROADS">Roads and transport</option>
                    <option value="WATER">Water and drainage</option>
                    <option value="ELECTRICITY">Electricity and streetlights</option>
                    <option value="SANITATION">Sanitation and waste</option>
                    <option value="PUBLIC_SAFETY">Public safety</option>
                    <option value="OTHER">Other</option>
                  </>
                )}
              </select>

              <label className="form-label" htmlFor="complaint-description">
                {isEmergencyForm ? 'What is happening right now?' : 'What happened?'}
              </label>
              <textarea
                className="form-input form-textarea"
                id="complaint-description"
                minLength={10}
                maxLength={1000}
                rows={4}
                placeholder={isEmergencyForm
                  ? 'Briefly describe the emergency and any immediate danger.'
                  : 'Describe the issue and how it affects the community.'}
                value={form.description}
                onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))}
                required
              />
              <div className="field-hint">{form.description.trim().length}/1000 characters</div>

              <div className="photo-upload-section">
                <label className="form-label" htmlFor="complaint-photo">
                  <Camera size={17} /> Add a photo (optional)
                </label>
                <input
                  className="form-input photo-file-input"
                  id="complaint-photo"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  capture="environment"
                  onChange={(event) => {
                    const file = event.target.files?.[0]
                    setPhotoError('')
                    if (!file) return
                    if (!imageExtensions[file.type]) {
                      selectImage(null)
                      setPhotoError('Choose a JPEG, PNG, or WebP image.')
                      event.target.value = ''
                      return
                    }
                    if (file.size >= MAX_IMAGE_SIZE) {
                      selectImage(null)
                      setPhotoError('The photo must be smaller than 5 MB.')
                      event.target.value = ''
                      return
                    }
                    selectImage(file)
                  }}
                  disabled={isSubmitting}
                />
                <p className="field-hint">Take a photo with your camera or choose an image. JPEG, PNG, or WebP under 5 MB.</p>
                {photoError && <p className="error-copy" role="alert">{photoError}</p>}
                {selectedImage && (
                  <div className="photo-preview-card">
                    <img src={imagePreview} alt="Preview of the problem photo" />
                    <div className="photo-preview-details">
                      <span><strong>{selectedImage.name}</strong></span>
                      <span>{(selectedImage.size / (1024 * 1024)).toFixed(2)} MB</span>
                    </div>
                    <button
                      type="button"
                      className="secondary-button photo-remove-button"
                      onClick={() => {
                        selectImage(null)
                        setPhotoError('')
                        const input = document.getElementById('complaint-photo')
                        if (input) input.value = ''
                      }}
                      disabled={isSubmitting}
                    >
                      <Trash2 size={16} /> Remove photo
                    </button>
                  </div>
                )}
              </div>

              <label className="form-label" htmlFor="complaint-address">Nearby landmark or address</label>
              <input
                className="form-input"
                id="complaint-address"
                type="text"
                minLength={3}
                maxLength={200}
                placeholder="For example: school entrance, north gate"
                value={form.addressText}
                onChange={(event) => setForm((current) => ({ ...current, addressText: event.target.value }))}
                required
              />

              <div className="location-control">
                <div>
                  <strong>Location (optional)</strong>
                  <p className="muted-copy">
                    {location
                      ? `GPS captured: ${location.lat.toFixed(5)}, ${location.lng.toFixed(5)}`
                      : 'Add your current GPS location to help responders find the issue.'}
                  </p>
                </div>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => captureLocation({ forReport: true })}
                  disabled={isLocating}
                >
                  {isLocating ? <LoaderCircle className="spin" size={16} /> : <MapPinned size={16} />}
                  {isLocating ? 'Getting location…' : location ? 'Update location' : 'Use my location'}
                </button>
              </div>
              {location && (
                <p className="field-hint">
                  Device location accuracy: about {Math.round(location.accuracy)} meters.
                  Coordinates: {location.lat.toFixed(6)}, {location.lng.toFixed(6)}.
                </p>
              )}
              {locationError && <p className="field-hint" role="status">{locationError}</p>}
              {isEmergencyForm && (
                <div className="emergency-guidance">
                  <p>If someone is in immediate danger, call <a href="tel:112">112</a> now. This alert does not replace emergency services.</p>
                  <label className="confirmation-check">
                    <input
                      type="checkbox"
                      checked={emergencyConfirmed}
                      onChange={(event) => setEmergencyConfirmed(event.target.checked)}
                    />
                    <span>I confirm this is an emergency and request an alert to village responders.</span>
                  </label>
                </div>
              )}
              {formError && <p className="error-copy" role="alert">{formError}</p>}

              <button type="submit" className="primary-button wide" disabled={isSubmitting}>
                {isSubmitting ? <LoaderCircle className="spin" size={18} /> : <Send size={18} />}
                {isSubmitting ? 'Submitting…' : isEmergencyForm ? 'Send emergency alert' : 'Submit complaint'}
              </button>
            </form>
          )}
        </section>
      )}

      <section className="report-list glass-card">
        <div className="panel-title-row">
          <h3>Recent reports</h3>
          <button type="button" className="ghost-button">View all</button>
        </div>

        {!authReady ? (
          <p className="muted-copy">Checking sign-in status…</p>
        ) : !user ? (
          <div className="empty-state">
            <p>Sign in to view reports linked to your account.</p>
            <Link className="secondary-button" to="/login">Sign in</Link>
          </div>
        ) : reportsLoading ? (
          <p className="muted-copy">Loading your reports…</p>
        ) : reportsError ? (
          <p className="error-copy" role="alert">Reports could not be loaded: {reportsError}</p>
        ) : reports.length === 0 ? (
          <p className="muted-copy">No reports have been submitted from this account yet.</p>
        ) : (
          <div className="report-items">
            {reports.map((report) => (
              <div key={report.id} className="report-row">
                <div>
                  <strong>{report.description || report.category || 'Village report'}</strong>
                  <small>{report.addressText || 'Location not provided'}</small>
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
                </div>
                <div className="report-meta">
                  <span className="mini-status">{String(report.status || 'SUBMITTED').replaceAll('_', ' ')}</span>
                  <small>{report.createdAt?.toDate?.().toLocaleString() || 'Date unavailable'}</small>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}

export default CitizenPortal
