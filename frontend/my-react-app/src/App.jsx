import { useEffect, useMemo, useRef, useState } from 'react'
import App2 from './App2.jsx'
import App3 from './App3.jsx'
import App4 from './App4.jsx'
import PixelBlast from './components/PixelBlast.jsx'

const API_BASE = 'http://localhost:8000'
const IMAGE_BASE = 'https://image.tmdb.org/t/p/w500'

const posterUrl = (path) => (path ? `${IMAGE_BASE}${path}` : '')

const dedupeById = (items = []) => {
  const seen = new Set()
  return items.filter((item) => {
    if (!item || !item.id || seen.has(item.id)) return false
    seen.add(item.id)
    return true
  })
}

const App = () => {
  const [view, setView] = useState('hub')
  const [searchType, setSearchType] = useState('movie')
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState([])
  const [trending, setTrending] = useState([])
  const [topRated, setTopRated] = useState([])
  const [people, setPeople] = useState([])
  const [watchlist, setWatchlist] = useState([])
  const [watches, setWatches] = useState([])
  const [selectedMovie, setSelectedMovie] = useState(null)
  const [modalOpen, setModalOpen] = useState(false)
  const [modalData, setModalData] = useState(null)
  const [showTrailer, setShowTrailer] = useState(true)
  const [aiOpen, setAiOpen] = useState(false)
  const [aiMessages, setAiMessages] = useState([
    { role: 'bot', text: "Ask anything about a movie I'm here to help" }
  ])
  const [aiPrompt, setAiPrompt] = useState('')
  const [watchedDate, setWatchedDate] = useState('')
  const [status, setStatus] = useState('')
  const [logStatus, setLogStatus] = useState('')
  const historyReady = useRef(false)
  const skipHistoryPush = useRef(false)
  const isHubView = view === 'hub'
  const isSongView = ['songs', 'listenlist', 'logged-songs', 'log-song'].includes(view)
  const isBookView = ['books', 'booklist', 'logged-books', 'log-book'].includes(view)
  const isWhatLogView = view !== 'hub' && view !== 'whatsong'

  const isInWatchlist = (movieId) => watchlist.some((item) => item.tmdb_id === movieId)
  const isLogged = (movieId) => watches.some((item) => item.tmdb_id === movieId)

  const apiFetch = async (path, options = {}) => {
    const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) }
    const response = await fetch(`${API_BASE}${path}`, { ...options, headers })
    if (!response.ok) {
      let message = 'Request failed'
      try {
        const data = await response.json()
        message = data.detail || message
      } catch (_) {
        message = `${response.status} ${response.statusText}`
      }
      throw new Error(message)
    }
    return response.json()
  }

  const loadHome = async () => {
    try {
      const [trend, top, ppl] = await Promise.all([
        apiFetch('/tmdb/trending'),
        apiFetch('/tmdb/top'),
        apiFetch('/tmdb/trending-people')
      ])
      setTrending(trend.results || [])
      setTopRated(top.results || [])
      setPeople(ppl.results || [])
    } catch (error) {
      setStatus(error.message)
    }
  }

  const loadWatchlist = async () => {
    try {
      const items = await apiFetch('/watchlist')
      setWatchlist(items || [])
    } catch (error) {
      setStatus(error.message)
    }
  }

  const loadWatches = async () => {
    try {
      const items = await apiFetch('/watches')
      setWatches(items || [])
    } catch (error) {
      setStatus(error.message)
    }
  }

  useEffect(() => {
    loadHome()
    loadWatchlist()
    loadWatches()
  }, [])

  useEffect(() => {
    const handlePop = (event) => {
      const nextView = event.state?.view || 'hub'
      skipHistoryPush.current = true
      setView(nextView)
    }
    window.addEventListener('popstate', handlePop)
    return () => window.removeEventListener('popstate', handlePop)
  }, [])

  useEffect(() => {
    if (!historyReady.current) {
      window.history.replaceState({ view }, '')
      historyReady.current = true
      return
    }
    if (skipHistoryPush.current) {
      skipHistoryPush.current = false
      return
    }
    window.history.pushState({ view }, '')
  }, [view])

  useEffect(() => {
    const appRoot = document.getElementById('app')
    document.body.classList.toggle('hub-mode', isHubView)
    appRoot?.classList.toggle('hub-shell', isHubView)
    return () => {
      document.body.classList.remove('hub-mode')
      appRoot?.classList.remove('hub-shell')
    }
  }, [isHubView])

  const onSearch = async (event) => {
    event.preventDefault()
    if (!searchQuery.trim()) return
    try {
      if (searchType === 'person') {
        const data = await apiFetch(`/tmdb/search/person?query=${encodeURIComponent(searchQuery)}`)
        setSearchResults(data.results || [])
        return
      }
      const data = await apiFetch(`/tmdb/search?query=${encodeURIComponent(searchQuery)}`)
      setSearchResults(data.results || [])
    } catch (error) {
      setStatus(error.message)
      setSearchResults([])
    }
  }

  const openMovieDetail = async (movieId) => {
    setModalOpen(true)
    setModalData({ type: 'loading' })
    setShowTrailer(true)
    try {
      const [movie, credits, videos] = await Promise.all([
        apiFetch(`/tmdb/movie/${movieId}`),
        apiFetch(`/tmdb/credits/${movieId}`),
        apiFetch(`/tmdb/videos/${movieId}`)
      ])
      const trailer = (videos.results || []).find(
        (video) => video.site === 'YouTube' && (video.type === 'Trailer' || video.type === 'Teaser')
      )
      setModalData({ type: 'movie', movie, credits, trailer })
    } catch (error) {
      setModalData({ type: 'error', message: error.message })
    }
  }

  const openPersonDetail = async (personId) => {
    setModalOpen(true)
    setModalData({ type: 'loading' })
    setShowTrailer(false)
    try {
      const [person, credits] = await Promise.all([
        apiFetch(`/tmdb/person/${personId}`),
        apiFetch(`/tmdb/person/${personId}/movie_credits`)
      ])
      const allCredits = dedupeById([...(credits.cast || []), ...(credits.crew || [])])
      const works = dedupeById([...(credits.cast || []), ...(credits.crew || [])])
        .filter((item) => item.poster_path)
        .sort((a, b) => (b.popularity || 0) - (a.popularity || 0))
        .slice(0, 12)
      setModalData({ type: 'person', person, works, allCredits })
    } catch (error) {
      setModalData({ type: 'error', message: error.message })
    }
  }

  const addToWatchlist = async (movie) => {
    if (isLogged(movie.id)) {
      setLogStatus('Movie already logged.')
      return
    }
    if (isInWatchlist(movie.id)) {
      setStatus('Already in watchlist.')
      return
    }
    try {
      await apiFetch('/watchlist', {
        method: 'POST',
        body: JSON.stringify({
          tmdb_id: movie.id,
          tmdb_title: movie.title,
          poster_path: movie.poster_path
        })
      })
      await loadWatchlist()
      setStatus('Added to watchlist.')
    } catch (error) {
      setStatus(error.message)
    }
  }

  const logMovie = async (event) => {
    event.preventDefault()
    if (!selectedMovie || !watchedDate) return
    if (isLogged(selectedMovie.id)) {
      setLogStatus('Movie already logged.')
      return
    }
    await apiFetch('/watches', {
      method: 'POST',
      body: JSON.stringify({
        tmdb_id: selectedMovie.id,
        tmdb_title: selectedMovie.title,
        poster_path: selectedMovie.poster_path,
        watched_at: new Date(watchedDate).toISOString()
      })
    })
    const toRemove = watchlist.find((item) => item.tmdb_id === selectedMovie.id)
    if (toRemove) {
      await apiFetch(`/watchlist/${toRemove.id}`, { method: 'DELETE' })
      await loadWatchlist()
    }
    setWatchedDate('')
    await loadWatches()
    setView('logged')
  }

  const sendAi = async (event) => {
    event.preventDefault()
    if (!aiPrompt.trim()) return
    const prompt = aiPrompt.trim()
    setAiPrompt('')
    setAiMessages((prev) => [...prev, { role: 'user', text: prompt }, { role: 'bot', text: 'Thinking...' }])
    try {
      const data = await apiFetch('/ai/recommend', { method: 'POST', body: JSON.stringify({ prompt }) })
      setAiMessages((prev) => {
        const updated = [...prev]
        updated[updated.length - 1] = { role: 'bot', text: data.reply || 'No response.' }
        return updated
      })
    } catch (error) {
      setAiMessages((prev) => {
        const updated = [...prev]
        updated[updated.length - 1] = { role: 'bot', text: error.message }
        return updated
      })
    }
  }

  const featuredMovie = useMemo(() => trending[0] || null, [trending])

  return (
    <div className={`page ${isHubView ? 'page-hub' : ''}`}>
      {view !== 'hub' && (
        <header className="topbar">
          <div className="brand">
            <span className="brand-mark">W</span>
            <span className="brand-name">WhatLog</span>
          </div>
          {view !== 'landing' && isWhatLogView && (
            <nav className="nav">
              {isSongView ? (
                <>
                  <button className={`nav-btn ${view === 'songs' ? 'active' : ''}`} onClick={() => setView('songs')}>
                    Home
                  </button>
                  <button className={`nav-btn ${view === 'listenlist' ? 'active' : ''}`} onClick={() => setView('listenlist')}>
                    Listenlist
                  </button>
                  <button className={`nav-btn ${view === 'logged-songs' ? 'active' : ''}`} onClick={() => setView('logged-songs')}>
                    Logged Songs
                  </button>
                </>
              ) : isBookView ? (
                <>
                  <button className={`nav-btn ${view === 'books' ? 'active' : ''}`} onClick={() => setView('books')}>
                    Home
                  </button>
                  <button className={`nav-btn ${view === 'booklist' ? 'active' : ''}`} onClick={() => setView('booklist')}>
                    Booklist
                  </button>
                  <button className={`nav-btn ${view === 'logged-books' ? 'active' : ''}`} onClick={() => setView('logged-books')}>
                    Logged Books
                  </button>
                </>
              ) : (
                <>
                  <button className={`nav-btn ${view === 'movies' ? 'active' : ''}`} onClick={() => setView('movies')}>
                    Home
                  </button>
                  <button className={`nav-btn ${view === 'watchlist' ? 'active' : ''}`} onClick={() => setView('watchlist')}>
                    Watchlist
                  </button>
                  <button className={`nav-btn ${view === 'logged' ? 'active' : ''}`} onClick={() => setView('logged')}>
                    Logged Films
                  </button>
                </>
              )}
            </nav>
          )}
        </header>
      )}

      {view === 'hub' && (
        <section className="hub-template">
          <div className="hub-stage">
            <PixelBlast
              className="hub-pixel-blast"
              variant="square"
              pixelSize={4}
              color="#33c7ff"
              patternScale={2}
              patternDensity={1}
              pixelJitter={0.18}
              enableRipples={true}
              rippleSpeed={0.52}
              rippleThickness={0.15}
              rippleIntensity={2.3}
              speed={0.5}
              edgeFade={0.25}
              pointerRadius={0.2}
              hoverStrength={1.45}
              dragRippleRate={22}
              clickBurst={10}
              transparent={true}
              antialias={true}
            />
            <div className="hub-content">
              <p className="hub-eyebrow">Welcome to the platform</p>
              <h1 className="hub-title">WHAT</h1>
              <p className="hub-lead">Choose where you want to start.</p>
              <div className="hub-actions">
                <button className="primary" onClick={() => setView('landing')}>WhatLog</button>
                <button className="ghost" onClick={() => setView('whatsong')}>WhatSong</button>
              </div>
            </div>
          </div>
        </section>
      )}

      {view === 'landing' && (
        <section className="landing-hero">
          <div className="landing-water"></div>
          <div className="landing-content">
            <p className="eyebrow">Welcome to WhatLog</p>
            <h1>Log the stories you hear, see and read.</h1>
            <p className="lead">Track movies and songs in one calm place. Start by choosing what you want to log.</p>
          </div>
          <div className="landing-actions">
            <button className="primary" onClick={() => setView('movies')}>Log Movies</button>
            <button className="ghost" onClick={() => setView('songs')}>Log Songs</button>
            <button className="ghost" onClick={() => setView('books')}>Log Books</button>
          </div>
        </section>
      )}

      {view === 'movies' && (
        <section className="view view-movies active">
          <section className="hero">
            <div className="hero-overlay"></div>
            <div className="hero-content">
              <p className="eyebrow">Now You've Watched it</p>
              <h1>Your private cinema log</h1>
              <p className="lead">Search Movies, log your watches, and keep a film diary that feels like your own streaming shelf.</p>
              <div className="hero-actions">
                <button className="primary" onClick={() => setView('log')}>Start logging</button>
                <button className="ghost" onClick={() => setView('watchlist')}>Browse your list</button>
              </div>
            </div>
            <div className="hero-card" id="hero-feature">
              <div className="hero-card-header">
                <h2>Top pick</h2>
                <p className="muted">From TMDB</p>
              </div>
              <div className="hero-feature-body">
                {featuredMovie ? (
                  <>
                    <h3>{featuredMovie.title}</h3>
                    <p className="muted">{featuredMovie.release_date || 'Release date unknown'}</p>
                    <button className="primary" onClick={() => openMovieDetail(featuredMovie.id)}>View details</button>
                  </>
                ) : (
                  <p className="muted">Loading a highlight...</p>
                )}
              </div>
            </div>
          </section>

          <div className="ai-fab" id="ai-fab" onClick={() => setAiOpen(true)}>Ask MovieBuddy</div>
          <div className={`ai-panel ${aiOpen ? 'open' : ''}`} id="ai-panel">
            <div className="ai-header">
              <div>
                <h3>MovieBuddy</h3>
              </div>
              <button className="ghost" onClick={() => setAiOpen(false)}>×</button>
            </div>
            <div className="ai-chat" id="ai-body">
              {aiMessages.map((msg, index) => (
                <div key={`msg-${index}`} className={`ai-msg ${msg.role}`}>{msg.text}</div>
              ))}
            </div>
            <form className="ai-form" id="ai-form" onSubmit={sendAi}>
              <input
                type="text"
                name="prompt"
                value={aiPrompt}
                onChange={(event) => setAiPrompt(event.target.value)}
                placeholder="e.g. moody sci-fi, under 2 hours"
              />
              <button type="submit" className="primary">Send</button>
            </form>
          </div>

          <section className="rail">
            <div className="rail-header">
              <div>
                <h2>Search</h2>
                <p className="muted">Find a movie or an actor.</p>
              </div>
              <form id="search-form" className="search-form" onSubmit={onSearch}>
                <select name="type" value={searchType} onChange={(event) => setSearchType(event.target.value)}>
                  <option value="movie">Movies</option>
                  <option value="person">People</option>
                </select>
                <input
                  type="text"
                  name="query"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Search for a movie or person..."
                  required
                />
                <button type="submit">Search</button>
              </form>
            </div>
            <div className="rail-track">
              {searchResults.length === 0 && <p className="muted">No results yet.</p>}
              {searchType === 'person'
                ? searchResults.map((person) => (
                    <article key={`person-${person.id}`} className="person-card" onClick={() => openPersonDetail(person.id)}>
                      <div className="poster" style={{ backgroundImage: `url(${posterUrl(person.profile_path)})` }}></div>
                      <div className="movie-info">
                        <h3>{person.name}</h3>
                        <p className="muted">Known for {person.known_for_department}</p>
                        <p>{person.known_for?.[0]?.title || person.known_for?.[0]?.name || 'Trending now'}</p>
                      </div>
                    </article>
                  ))
                : searchResults.map((movie) => (
                    <article key={`movie-${movie.id}`} className="movie-card" onClick={() => openMovieDetail(movie.id)}>
                      <div className="poster" style={{ backgroundImage: `url(${posterUrl(movie.poster_path)})` }}></div>
                      <div className="movie-info">
                        <h3>{movie.title}</h3>
                        <p className="muted">{movie.release_date || 'No release date'}</p>
                        <div className="card-actions">
                          <button className="ghost" onClick={(event) => {
                            event.stopPropagation()
                            setSelectedMovie(movie)
                            setView('log')
                          }}>
                            Log film
                          </button>
                        </div>
                      </div>
                    </article>
                  ))}
            </div>
          </section>

          <section className="rail">
            <div className="rail-header">
              <div>
                <h2>Trending now</h2>
                <p className="muted">What everyone is watching this week.</p>
              </div>
            </div>
            <div className="rail-track">
              {trending.map((movie) => (
                <article key={`trend-${movie.id}`} className="movie-card" onClick={() => openMovieDetail(movie.id)}>
                  <div className="poster" style={{ backgroundImage: `url(${posterUrl(movie.poster_path)})` }}></div>
                  <div className="movie-info">
                    <h3>{movie.title}</h3>
                    <p className="muted">{movie.release_date || 'No release date'}</p>
                  </div>
                </article>
              ))}
            </div>
          </section>

          <section className="rail">
            <div className="rail-header">
              <div>
                <h2>Top rated films</h2>
                <p className="muted">Critic favorites with staying power.</p>
              </div>
            </div>
            <div className="rail-track">
              {topRated.map((movie) => (
                <article key={`top-${movie.id}`} className="movie-card" onClick={() => openMovieDetail(movie.id)}>
                  <div className="poster" style={{ backgroundImage: `url(${posterUrl(movie.poster_path)})` }}></div>
                  <div className="movie-info">
                    <h3>{movie.title}</h3>
                    <p className="muted">{movie.release_date || 'No release date'}</p>
                  </div>
                </article>
              ))}
            </div>
          </section>

          <section className="rail">
            <div className="rail-header">
              <div>
                <h2>Trending actors</h2>
                <p className="muted">Faces lighting up the screen this week.</p>
              </div>
            </div>
            <div className="rail-track">
              {people.map((person) => (
                <article key={`person-trend-${person.id}`} className="person-card" onClick={() => openPersonDetail(person.id)}>
                  <div className="poster" style={{ backgroundImage: `url(${posterUrl(person.profile_path)})` }}></div>
                  <div className="movie-info">
                    <h3>{person.name}</h3>
                    <p className="muted">Known for {person.known_for_department}</p>
                    <p>{person.known_for?.[0]?.title || person.known_for?.[0]?.name || 'Trending now'}</p>
                  </div>
                </article>
              ))}
            </div>
          </section>
        </section>
      )}

      {view === 'log' && (
        <section className="view view-log active">
          <section className="panel" id="log-panel">
            <div className="panel-header">
              <h2>Log a film</h2>
              <p className="muted">Add a watch entry with the date you watched.</p>
            </div>
            <div className="watch-content">
              <div className="watch-movie" id="selected-movie">
                {selectedMovie ? (
                  <div className="selected">
                    <div className="poster" style={{ backgroundImage: `url(${posterUrl(selectedMovie.poster_path)})` }}></div>
                    <div>
                      <h3>{selectedMovie.title}</h3>
                      <p className="muted">{selectedMovie.release_date || 'Release date unknown'}</p>
                    </div>
                  </div>
                ) : (
                  <p className="muted">Choose a movie to start logging.</p>
                )}
              </div>
              <form id="watch-form" className="watch-form" onSubmit={logMovie}>
                <label>
                  Watched date
                  <input
                    type="date"
                    name="watched_at"
                    value={watchedDate}
                    onChange={(event) => setWatchedDate(event.target.value)}
                    required
                  />
                </label>
                <button type="submit" className="primary">Save log</button>
              </form>
            </div>
            {logStatus && <div className="status error">{logStatus}</div>}
          </section>
        </section>
      )}

      {view === 'watchlist' && (
        <section className="view view-watchlist active">
          <section className="rail">
            <div className="rail-header">
              <div>
                <h2>Watchlist</h2>
                <p className="muted">Movies you plan to watch.</p>
              </div>
            </div>
            <div className="rail-track compact vertical">
              {watchlist.length === 0 && <p className="muted">No watchlist items yet.</p>}
              {watchlist.map((item) => (
                <article key={`watchlist-${item.id}`} className="movie-card watch-card compact-card">
                  <div className="poster" style={{ backgroundImage: `url(${posterUrl(item.poster_path)})` }}></div>
                  <div className="movie-info">
                    <h3>{item.tmdb_title || `TMDB #${item.tmdb_id}`}</h3>
                    <p className="muted">Added {item.added_at ? new Date(item.added_at).toLocaleDateString() : ''}</p>
                    <div className="card-actions">
                      <button className="ghost" onClick={() => apiFetch(`/watchlist/${item.id}`, { method: 'DELETE' }).then(loadWatchlist)}>Remove</button>
                      <button onClick={() => apiFetch(`/tmdb/movie/${item.tmdb_id}`).then((data) => { setSelectedMovie(data); setView('log') })}>Log film</button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>
        </section>
      )}

      {view === 'logged' && (
        <section className="view view-logged active">
          <section className="rail">
            <div className="rail-header">
              <div>
                <h2>Logged films</h2>
                <p className="muted">Everything you have already watched.</p>
              </div>
            </div>
            <div className="rail-track compact vertical">
              {watches.length === 0 && <p className="muted">No logged films yet.</p>}
              {watches.map((watch) => (
                <article key={`watch-${watch.id}`} className="movie-card watch-card compact-card">
                  <div className="poster" style={{ backgroundImage: `url(${posterUrl(watch.poster_path)})` }}></div>
                  <div className="movie-info">
                    <h3>{watch.tmdb_title || `TMDB #${watch.tmdb_id}`}</h3>
                    <p className="muted">Watched {watch.watched_at ? new Date(watch.watched_at).toLocaleDateString() : ''}</p>
                    <div className="card-actions">
                      <button className="ghost" onClick={() => apiFetch(`/watches/${watch.id}`, { method: 'DELETE' }).then(loadWatches)}>Delete</button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>
        </section>
      )}

      {(view === 'songs' || view === 'listenlist' || view === 'logged-songs' || view === 'log-song') && (
        <App2 view={view} setView={setView} />
      )}

      {(view === 'books' || view === 'booklist' || view === 'logged-books' || view === 'log-book') && (
        <App3 view={view} setView={setView} />
      )}

      {view === 'whatsong' && (
        <App4 setView={setView} />
      )}

      {modalOpen && (
        <div className="modal open" onClick={(event) => { if (event.target.classList.contains('modal')) setModalOpen(false) }}>
          <div className="modal-card">
            <button className="modal-close" onClick={() => setModalOpen(false)}>×</button>
            <div className="modal-body">
              {modalData?.type === 'loading' && <p className="muted">Loading details...</p>}
              {modalData?.type === 'error' && <p className="muted">{modalData.message}</p>}
              {modalData?.type === 'movie' && (
                <div className="detail-grid">
                  <div className="poster" style={{ backgroundImage: `url(${posterUrl(modalData.movie.poster_path)})` }}></div>
                  <div className="detail-info">
                    <h2>{modalData.movie.title}</h2>
                    <p className="muted">{modalData.movie.tagline || modalData.movie.release_date || 'No tagline'}</p>
                    <p>{modalData.movie.overview || 'No logline available.'}</p>
                    <div className="detail-meta">
                      <span><strong>Director:</strong> {modalData.credits?.crew?.find((p) => p.job === 'Director')?.name || 'Unknown'}</span>
                      <span><strong>Runtime:</strong> {modalData.movie.runtime ? `${modalData.movie.runtime} min` : 'N/A'}</span>
                    </div>
                    <div className="crew">
                      {(modalData.credits?.crew || []).slice(0, 8).map((person) => (
                        <button key={`crew-${person.id}`} className="crew-chip" onClick={() => openPersonDetail(person.id)}>
                          {person.name} · {person.job}
                        </button>
                      ))}
                    </div>
                    <div className="cast">
                      {(modalData.credits?.cast || []).slice(0, 8).map((actor) => (
                        <button key={`cast-${actor.id}`} className="cast-card" onClick={() => openPersonDetail(actor.id)}>
                          <div className="poster" style={{ backgroundImage: `url(${posterUrl(actor.profile_path)})` }}></div>
                          <span>{actor.name}</span>
                        </button>
                      ))}
                    </div>
                    <div className="detail-actions">
                      <button className="ghost" onClick={() => addToWatchlist(modalData.movie)}>Add to watchlist</button>
                      {status && <div className="status success">{status}</div>}
                      <button className="primary" onClick={() => { setSelectedMovie(modalData.movie); setModalOpen(false); setView('log') }}>Log film</button>
                    </div>
                    {modalData.trailer ? (
                      <div className="trailer">
                        <button className="ghost" onClick={() => setShowTrailer((prev) => !prev)}>
                          {showTrailer ? 'Hide trailer' : 'Watch the trailer now'}
                        </button>
                        {showTrailer && (
                          <div className="trailer-frame">
                            <iframe
                              src={`https://www.youtube.com/embed/${modalData.trailer.key}?autoplay=1&mute=1`}
                              title="Trailer"
                              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                              allowFullScreen
                            ></iframe>
                          </div>
                        )}
                      </div>
                    ) : (
                      <p className="muted">Trailer not available.</p>
                    )}
                  </div>
                </div>
              )}

              {modalData?.type === 'person' && (
                <div className="detail-grid person-detail">
                  <div className="poster" style={{ backgroundImage: `url(${posterUrl(modalData.person.profile_path)})` }}></div>
                  <div className="detail-info">
                    <h2>{modalData.person.name}</h2>
                    <p className="muted">{modalData.person.known_for_department || 'Person'}</p>
                    <p>{modalData.person.biography || 'No biography available.'}</p>
                    <div className="progress-card">
                      {(() => {
                        const credits = modalData.allCredits || []
                        const totalWorks = credits.length
                        const watchedCount = credits.reduce((count, credit) => {
                          if (!credit?.id) return count
                          return watches.some((watch) => watch.tmdb_id === credit.id) ? count + 1 : count
                        }, 0)
                        const percent = totalWorks ? Math.round((watchedCount / totalWorks) * 100) : 0
                        return (
                          <>
                            <div className="progress-header">
                              <span>Completed</span>
                              <span>{watchedCount} / {totalWorks || 0}</span>
                            </div>
                            <div className="progress-bar">
                              <div className="progress-fill" style={{ width: `${percent}%` }}></div>
                            </div>
                            <p className="muted">{percent}% of this person’s film work logged.</p>
                          </>
                        )
                      })()}
                    </div>
                    <div className="works-grid">
                      {modalData.works.map((work) => (
                        <button key={`work-${work.id}`} className="work-card" onClick={() => openMovieDetail(work.id)}>
                          <div className="poster" style={{ backgroundImage: `url(${posterUrl(work.poster_path)})` }}></div>
                          <span>{work.title || work.name}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default App
