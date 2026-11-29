import { useEffect, useState } from 'react'
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore'
import { ExternalLink } from 'lucide-react'
import { db } from '../config/firebaseFirestore'

function LiveNewsSection() {
  const [news, setNews] = useState(null)
  const [loadError, setLoadError] = useState('')

  useEffect(() => onSnapshot(
    query(collection(db, 'news'), orderBy('publishedAt', 'desc'), limit(3)),
    (snapshot) => {
      setNews(snapshot.docs.map((document) => ({ ...document.data(), id: document.id })))
      setLoadError('')
    },
    (error) => {
      console.error('Could not load published news:', error)
      setNews([])
      setLoadError(error.message)
    },
  ), [])

  return (
    <section className="announcement-strip" id="latest-news">
      <div className="section-heading narrow">
        <span className="eyebrow">Official updates</span>
        <h2>Latest news</h2>
      </div>
      {news === null ? (
        <p className="muted-copy">Loading latest news…</p>
      ) : loadError ? (
        <p className="error-copy" role="alert">News could not be loaded: {loadError}</p>
      ) : news.length === 0 ? (
        <p className="muted-copy">No official news has been synchronized yet. Please check back soon.</p>
      ) : (
        <div className="announcement-grid">
          {news.map((item) => (
            <article key={item.id} className="announcement-card glass-card">
              <span className="pill priority-pill">{item.sourceName || 'Official news'}</span>
              <h3>{item.title}</h3>
              <p>{item.body}</p>
              <small>{item.publishedAt?.toDate?.().toLocaleString() || 'Recently published'}</small>
              {item.articleUrl && (
                <a className="news-source-link" href={item.articleUrl} target="_blank" rel="noreferrer">
                  Read original article <ExternalLink size={14} />
                </a>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  )
}

export default LiveNewsSection
