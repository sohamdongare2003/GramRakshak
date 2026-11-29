import { useEffect, useState } from 'react'
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore'
import { Siren } from 'lucide-react'
import { db } from '../config/firebaseFirestore'

function LiveEmergencyPanel() {
  const [liveAlert, setLiveAlert] = useState(null)
  const [loadError, setLoadError] = useState(false)

  useEffect(() => onSnapshot(
    query(collection(db, 'emergencyAlerts'), orderBy('createdAt', 'desc'), limit(1)),
    (snapshot) => {
      setLiveAlert(snapshot.empty ? null : snapshot.docs[0].data())
      setLoadError(false)
    },
    (error) => {
      console.error('Could not load live emergency alerts:', error)
      setLiveAlert(null)
      setLoadError(true)
    },
  ), [])

  const status = liveAlert?.status?.replaceAll('_', ' ').toLowerCase()
  const time = liveAlert?.createdAt?.toDate?.().toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  })

  return (
    <div className="glass-card sos-panel">
      <div className="panel-header">
        <span className={`status-dot ${liveAlert ? 'danger' : 'safe'}`} />
        <span>{liveAlert ? 'Active SOS alert' : 'Emergency watch'}</span>
      </div>
      <div className={`sos-ring ${liveAlert ? 'active' : ''}`}>
        <div className="sos-core">
          <Siren size={32} />
        </div>
      </div>
      <div className="sos-meta" aria-live="polite">
        {liveAlert ? (
          <>
            <strong>{liveAlert.category || 'Emergency'} SOS</strong>
            <span>{status ? `Status: ${status}` : 'New SOS submitted'}{time ? ` · ${time}` : ''}</span>
          </>
        ) : (
          <>
            <strong>{loadError ? 'Live alerts unavailable' : 'No active SOS alerts'}</strong>
            <span>{loadError ? 'Please try again later.' : 'New emergency alerts will appear here.'}</span>
          </>
        )}
      </div>
    </div>
  )
}

export default LiveEmergencyPanel
