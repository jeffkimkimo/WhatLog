import { useEffect, useMemo, useRef, useState } from 'react'

const API_BASE = 'http://localhost:8000'
const LASTFM_BASE = 'https://ws.audioscrobbler.com/2.0/'
const LASTFM_KEY = (import.meta.env.VITE_LASTFM_API_KEY || '').trim()
const LASTFM_PLACEHOLDER_HASH = '2a96cbd8b46e442fc41c2b86b821562f'

const sanitizeImageUrl = (url) => {
  if (!url || typeof url !== 'string') return ''
  const cleaned = url.trim()
  if (!cleaned) return ''
  const httpsUrl = cleaned.replace(/^http:\/\//, 'https://')
  if (httpsUrl.includes(LASTFM_PLACEHOLDER_HASH)) return ''
  return httpsUrl
}

const trackImage = (item) => {
  if (item?.image_url) {
    return sanitizeImageUrl(item.image_url)
  }
  const images = item?.image?.length ? item.image : item?.album?.image || []
  const preferred =
    images.find((img) => img.size === 'extralarge' && img?.['#text']?.trim()) ||
    images.find((img) => img.size === 'large' && img?.['#text']?.trim()) ||
    images.find((img) => img.size === 'medium' && img?.['#text']?.trim()) ||
    images.find((img) => img?.['#text']?.trim())

  const url = sanitizeImageUrl(preferred?.['#text'] || '')
  return url
}

const posterStyle = (item) => {
  const image = trackImage(item)
  return image
    ? { backgroundImage: `url(${image})`, backgroundColor: '#1b1b27' }
    : { backgroundImage: 'linear-gradient(140deg, #1b1b27, #2b3445)', backgroundColor: '#1b1b27' }
}

const normalizeTrack = (track) => ({
  name: track?.name || '',
  artist: track?.artist?.name || track?.artist || '',
  image: track?.image || [],
  album: track?.album || null
})

const normalizeListenlist = (items) =>
  (items || []).filter((item) => item?.track && item?.artist)

const normalizeLogs = (items) =>
  (items || []).filter((item) => item?.track && item?.artist)

  const formatCount = (value) => {
    const number = Number(value)
    if (!Number.isFinite(number)) return ''
    return number.toLocaleString()
  }

const statusTone = (message = '') => (/already|error|failed/i.test(message) ? 'error' : 'success')

const trackKey = (track) => {
  const artist = track?.artist?.name || track?.artist || ''
  return `${track?.mbid || 'no-id'}-${track?.name || ''}-${artist}`
}

const normalizeArtistName = (value = '') => value.trim().toLowerCase()
const normalizeTrackName = (value = '') => value.trim().toLowerCase()

const App2 = ({ view, setView }) => {
  const [searchType, setSearchType] = useState('track')
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState([])
  const [trendingTracks, setTrendingTracks] = useState([])
  const [topRatedTracks, setTopRatedTracks] = useState([])
  const [trendingArtists, setTrendingArtists] = useState([])
  const [selectedTrack, setSelectedTrack] = useState(null)
  const [aiOpen, setAiOpen] = useState(false)
  const [aiMessages, setAiMessages] = useState([
    { role: 'bot', text: "Ask SongBuddy for something to listen to." }
  ])
  const [aiPrompt, setAiPrompt] = useState('')
  const [artistModalOpen, setArtistModalOpen] = useState(false)
  const [artistModalData, setArtistModalData] = useState(null)
  const [listenlist, setListenlist] = useState([])
  const [logs, setLogs] = useState([])
  const [status, setStatus] = useState('')
  const [logStatus, setLogStatus] = useState('')
  const [cardStatus, setCardStatus] = useState({})
  const cardTimers = useRef({})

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

  const lastfmFetch = async (params) => {
    if (!LASTFM_KEY) throw new Error('VITE_LASTFM_API_KEY is not set')

    const query = new URLSearchParams({
      api_key: LASTFM_KEY,
      format: 'json',
      ...params
    })

    const response = await fetch(`${LASTFM_BASE}?${query.toString()}`)
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`)

    const data = await response.json()
    if (data?.error) throw new Error(data.message || 'Last.fm request failed')

    return data
  }

  const enrichTrackImage = async (track) => {
    if (trackImage(track)) return track

    const name = track?.name || ''
    const artist = track?.artist?.name || track?.artist || ''
    if (!name || !artist) return track

    try {
      const data = await lastfmFetch({
        method: 'track.getInfo',
        track: name,
        artist,
        autocorrect: 1
      })

      const album = data?.track?.album || null
      let albumImages = album?.image || data?.track?.image || []
      if (!albumImages?.length && album?.title) {
        const albumInfo = await lastfmFetch({
          method: 'album.getInfo',
          artist,
          album: album.title,
          autocorrect: 1
        })
        albumImages = albumInfo?.album?.image || albumImages
      }
      if (!albumImages?.length) return track

      return {
        ...track,
        artist,
        image: albumImages,
        album: album || track?.album || null
      }
    } catch {
      return track
    }
  }

  const enrichTracks = async (tracks) => Promise.all((tracks || []).map(enrichTrackImage))

  const openArtistDetail = async (artist) => {
    const name = artist?.name || artist?.artist || ''
    if (!name) return
    setArtistModalOpen(true)
    setArtistModalData({ type: 'loading' })
    try {
      const [info, top] = await Promise.all([
        lastfmFetch({ method: 'artist.getInfo', artist: name, autocorrect: 1 }),
        lastfmFetch({ method: 'artist.getTopTracks', artist: name, limit: 12, autocorrect: 1 })
      ])
      const tracks = await enrichTracks(top?.toptracks?.track || [])
      const artistData = info?.artist || artist
      const mbid = artistData?.mbid || artist?.mbid || ''
      let totalTracks = null
      let imageUrl = ''
      if (mbid) {
        try {
          const [countData, imageData] = await Promise.all([
            apiFetch(`/musicbrainz/artist/${mbid}/recordings/count`),
            apiFetch(`/musicbrainz/artist/${mbid}/image`)
          ])
          totalTracks = Number.isFinite(Number(countData?.count)) ? Number(countData.count) : null
          imageUrl = imageData?.image_url || ''
        } catch (_) {
          totalTracks = null
          imageUrl = ''
        }
      }
      if (!totalTracks) {
        const totalTracksRaw = top?.toptracks?.['@attr']?.total
        totalTracks = Number.isFinite(Number(totalTracksRaw)) ? Number(totalTracksRaw) : null
      }
      setArtistModalData({
        type: 'artist',
        artist: { ...artistData, image_url: imageUrl || artistData?.image_url || '' },
        tracks,
        totalTracks
      })
    } catch (error) {
      setArtistModalData({ type: 'error', message: error.message })
    }
  }

  const openArtistCard = async (artist) => {
    const mbid = artist?.mbid || ''
    if (!mbid || artist?.image_url) {
      openArtistDetail(artist)
      return
    }
    setArtistModalOpen(true)
    setArtistModalData({ type: 'loading' })
    try {
      const imageData = await apiFetch(`/musicbrainz/artist/${mbid}/image`)
      const artistWithImage = { ...artist, image_url: imageData?.image_url || '' }
      openArtistDetail(artistWithImage)
    } catch (_) {
      openArtistDetail(artist)
    }
  }

  const loadHome = async () => {
    try {
      const [trend, top, artists] = await Promise.all([
        lastfmFetch({ method: 'chart.getTopTracks', limit: 12 }),
        lastfmFetch({ method: 'geo.getTopTracks', country: 'United States', limit: 12 }),
        lastfmFetch({ method: 'chart.getTopArtists', limit: 12 })
      ])
      const trendItems = trend?.tracks?.track || []
      const topItems = top?.tracks?.track || []
      const artistItems = artists?.artists?.artist || []
      setTrendingTracks(await enrichTracks(trendItems))
      setTopRatedTracks(await enrichTracks(topItems))
      setTrendingArtists(artistItems)
    } catch (error) {
      setStatus(error.message)
    }
  }

  const loadListenlist = async () => {
    try {
      const items = await apiFetch('/listenlist-songs')
      setListenlist(normalizeListenlist(items))
    } catch (_) {
      setListenlist([])
    }
  }

  const loadLogs = async () => {
    try {
      const items = await apiFetch('/song-logs')
      setLogs(normalizeLogs(items))
    } catch (_) {
      setLogs([])
    }
  }

  useEffect(() => {
    loadHome()
    loadListenlist()
    loadLogs()
  }, [])

  useEffect(() => {
    if (!status) return
    const timeoutId = window.setTimeout(() => {
      setStatus('')
    }, 3000)
    return () => window.clearTimeout(timeoutId)
  }, [status])

  const setCardStatusFor = (key, message) => {
    if (!key) return
    setCardStatus((prev) => ({ ...prev, [key]: message }))
    if (cardTimers.current[key]) {
      window.clearTimeout(cardTimers.current[key])
    }
    cardTimers.current[key] = window.setTimeout(() => {
      setCardStatus((prev) => {
        const next = { ...prev }
        delete next[key]
        return next
      })
      delete cardTimers.current[key]
    }, 3000)
  }

  const onSearch = async (event) => {
    event.preventDefault()
    setStatus('')
    if (!searchQuery.trim()) return

    try {
      if (searchType === 'artist') {
        const data = await lastfmFetch({
          method: 'artist.search',
          artist: searchQuery.trim(),
          limit: 12
        })
        const results = data?.results?.artistmatches?.artist || []
        setSearchResults(Array.isArray(results) ? results : [results])
        return
      }

      const data = await lastfmFetch({
        method: 'track.search',
        track: searchQuery.trim(),
        limit: 12
      })
      const results = data?.results?.trackmatches?.track || []
      const items = Array.isArray(results) ? results : [results]
      setSearchResults(await enrichTracks(items))
    } catch (error) {
      setStatus(error.message)
      setSearchResults([])
    }
  }

  const isInListenlist = (track) =>
    listenlist.some((item) => item.track === track.name && item.artist === (track.artist?.name || track.artist))

  const isLogged = (track) =>
    logs.some((item) => item.track === track.name && item.artist === (track.artist?.name || track.artist))

  const selectTrack = async (track) => {
    const enriched = await enrichTrackImage(track)
    setSelectedTrack(normalizeTrack(enriched))
    if (setView) setView('log-song')
  }

  const addToListenlist = async (track, key) => {
    if (isLogged(track)) {
      setCardStatusFor(key, 'Song already logged.')
      return
    }
    if (isInListenlist(track)) {
      setCardStatusFor(key, 'Already in listenlist.')
      return
    }
    const enriched = await enrichTrackImage(track)
    const normalized = normalizeTrack(enriched)
    const imageUrl = trackImage(enriched)
    try {
      await apiFetch('/listenlist-songs', {
        method: 'POST',
        body: JSON.stringify({
          track: normalized.name,
          artist: normalized.artist,
          image_url: imageUrl || null
        })
      })
      await loadListenlist()
      setCardStatusFor(key, 'Added to listenlist.')
    } catch (error) {
      setCardStatusFor(key, error.message)
    }
  }

  const logTrack = async (event) => {
    event.preventDefault()
    setLogStatus('')
    if (!selectedTrack) return
    if (isLogged(selectedTrack)) {
      setLogStatus('Song already logged.')
      return
    }
    const enriched = await enrichTrackImage(selectedTrack)
    const normalized = normalizeTrack(enriched)
    const imageUrl = trackImage(enriched)
    await apiFetch('/song-logs', {
      method: 'POST',
      body: JSON.stringify({
        track: normalized.name,
        artist: normalized.artist,
        image_url: imageUrl || null
      })
    })
    const toRemove = listenlist.find(
      (item) => item.track === normalized.name && item.artist === normalized.artist
    )
    if (toRemove?.id) {
      await apiFetch(`/listenlist-songs/${toRemove.id}`, { method: 'DELETE' })
      await loadListenlist()
    }
    await loadLogs()
    if (setView) setView('logged-songs')
  }

  const sendAi = async (event) => {
    event.preventDefault()
    if (!aiPrompt.trim()) return
    const prompt = aiPrompt.trim()
    setAiPrompt('')
    setAiMessages((prev) => [...prev, { role: 'user', text: prompt }, { role: 'bot', text: 'Thinking...' }])
    try {
      const data = await apiFetch('/ai/song-recommend', {
        method: 'POST',
        body: JSON.stringify({ prompt })
      })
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

  const featuredTrack = useMemo(() => trendingTracks[0] || null, [trendingTracks])

  return (
    <div className="view view-songs active">
      {(view === 'songs' || !view) && (
        <section className="view view-songs active">
          <section className="hero hero-song">
            <div className="hero-overlay"></div>
            <div className="hero-beat"></div>
            <div className="hero-content">
              <p className="eyebrow">Now Playing</p>
              <h1>A listening log that feels alive</h1>
              <p className="lead">Track the songs that hit you right now. Search, save, and keep a log with rhythm.</p>
              <div className="hero-actions">
                <button
                  className="primary"
                  onClick={() => {
                    if (featuredTrack) selectTrack(featuredTrack)
                  }}
                >
                  Log a listen
                </button>
                <button className="ghost" onClick={() => setView && setView('listenlist')}>
                  Open listenlist
                </button>
              </div>
            </div>
            <div className="hero-card" id="hero-track">
              <div className="hero-card-header">
                <h2>Top track</h2>
                <p className="muted">Curated from Last.fm</p>
              </div>
              <div className="hero-feature-body">
                {featuredTrack ? (
                  <>
                    <h3>{featuredTrack.name}</h3>
                    <p className="muted">{featuredTrack.artist?.name || featuredTrack.artist}</p>
                    <button className="primary" onClick={() => selectTrack(featuredTrack)}>
                      Start listening
                    </button>
                  </>
                ) : (
                  <p className="muted">Loading a highlight...</p>
                )}
              </div>
            </div>
            {status && <div className="status success">{status}</div>}
          </section>

          <div className="ai-fab" onClick={() => setAiOpen(true)}>Ask SongBuddy</div>
          <div className={`ai-panel ${aiOpen ? 'open' : ''}`}>
            <div className="ai-header">
              <div>
                <h3>SongBuddy</h3>
              </div>
              <button className="ghost" onClick={() => setAiOpen(false)}>×</button>
            </div>
            <div className="ai-chat">
              {aiMessages.map((msg, index) => (
                <div key={`song-msg-${index}`} className={`ai-msg ${msg.role}`}>{msg.text}</div>
              ))}
            </div>
            <form className="ai-form" onSubmit={sendAi}>
              <input
                type="text"
                name="prompt"
                value={aiPrompt}
                onChange={(event) => setAiPrompt(event.target.value)}
                placeholder="e.g. mellow indie, late-night drive"
              />
              <button type="submit" className="primary">Send</button>
            </form>
          </div>

          <section className="rail">
            <div className="rail-header">
              <div>
                <h2>Search</h2>
                <p className="muted">Find a song or an artist.</p>
              </div>
              <form id="song-search-form" className="search-form" onSubmit={onSearch}>
                <select name="type" value={searchType} onChange={(event) => setSearchType(event.target.value)}>
                  <option value="track">Songs</option>
                  <option value="artist">Artists</option>
                </select>
                <input
                  type="text"
                  name="query"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Search for a song or artist..."
                  required
                />
                <button type="submit">Search</button>
              </form>
            </div>
            <div className="rail-track">
              {searchResults.length === 0 && <p className="muted">No results yet.</p>}
              {searchType === 'artist'
                ? searchResults.map((artist, index) => (
                    <article
                      key={`artist-search-${artist.mbid || artist.name}-${index}`}
                      className="movie-card watch-card compact-card"
                      onClick={() => openArtistDetail(artist)}
                    >
                      <div className="movie-info">
                        <h3>{artist.name}</h3>
                        <p className="muted">Artist</p>
                      </div>
                    </article>
                  ))
                : searchResults.map((track, index) => {
                    const key = trackKey(track)
                    const message = cardStatus[key]
                    return (
                      <article key={`track-${track.mbid || track.name}-${index}`} className="movie-card">
                        <div className="poster" style={posterStyle(track)}></div>
                        <div className="movie-info">
                          <h3>{track.name}</h3>
                          <p className="muted">{track.artist}</p>
                          <div className="card-actions">
                            <button
                              className="ghost"
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation()
                                selectTrack(track)
                              }}
                            >
                              Log song
                            </button>
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation()
                                addToListenlist(track, key)
                              }}
                            >
                              Add to listenlist
                            </button>
                          </div>
                          {message && <div className={`status ${statusTone(message)}`}>{message}</div>}
                        </div>
                      </article>
                    )
                  })}
            </div>
          </section>

          <section className="rail">
            <div className="rail-header">
              <div>
                <h2>Trending songs</h2>
                <p className="muted">What listeners are playing right now.</p>
              </div>
            </div>
            <div className="rail-track">
              {trendingTracks.map((track, index) => {
                const key = trackKey(track)
                const message = cardStatus[key]
                return (
                  <article key={`trend-${track.mbid || track.name}-${index}`} className="movie-card">
                    <div className="poster" style={posterStyle(track)}></div>
                    <div className="movie-info">
                      <h3>{track.name}</h3>
                      <p className="muted">{track.artist?.name || track.artist}</p>
                      <div className="card-actions">
                        <button
                          className="ghost"
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation()
                            selectTrack(track)
                          }}
                        >
                          Log song
                        </button>
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation()
                            addToListenlist(track, key)
                          }}
                        >
                          Add to listenlist
                        </button>
                      </div>
                      {message && <div className={`status ${statusTone(message)}`}>{message}</div>}
                    </div>
                  </article>
                )
              })}
            </div>
          </section>

          <section className="rail">
            <div className="rail-header">
              <div>
                <h2>Top rated songs</h2>
                <p className="muted">The tracks with the highest listener love.</p>
              </div>
            </div>
            <div className="rail-track">
              {topRatedTracks.map((track, index) => {
                const key = trackKey(track)
                const message = cardStatus[key]
                return (
                  <article key={`top-${track.mbid || track.name}-${index}`} className="movie-card">
                    <div className="poster" style={posterStyle(track)}></div>
                    <div className="movie-info">
                      <h3>{track.name}</h3>
                      <p className="muted">{track.artist?.name || track.artist}</p>
                      <div className="card-actions">
                        <button
                          className="ghost"
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation()
                            selectTrack(track)
                          }}
                        >
                          Log song
                        </button>
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation()
                            addToListenlist(track, key)
                          }}
                        >
                          Add to listenlist
                        </button>
                      </div>
                      {message && <div className={`status ${statusTone(message)}`}>{message}</div>}
                    </div>
                  </article>
                )
              })}
            </div>
          </section>

          <section className="rail">
            <div className="rail-header">
              <div>
                <h2>Trending artists</h2>
                <p className="muted">Artists listeners are returning to most.</p>
              </div>
            </div>
            <div className="rail-track">
              {trendingArtists.map((artist, index) => (
                <article
                  key={`artist-${artist.mbid || artist.name}-${index}`}
                  className="movie-card watch-card compact-card artist-card"
                  onClick={() => openArtistCard(artist)}
                >
                  <div className="poster" style={posterStyle(artist)}></div>
                  <div className="movie-info">
                    <h3>{artist.name}</h3>
                    <p className="muted">
                      {artist.playcount ? `${formatCount(artist.playcount)} plays` : 'Top artist'}
                    </p>
                  </div>
                </article>
              ))}
            </div>
          </section>
        </section>
      )}

      {view === 'log-song' && (
        <section className="view view-log active">
          <section className="panel" id="song-log-panel">
            <div className="panel-header">
              <h2>Log a song</h2>
              <p className="muted">Add a listening entry the moment you hear it.</p>
            </div>
            <div className="watch-content">
              <div className="watch-movie" id="selected-track">
                {selectedTrack ? (
                  <div className="selected">
                    <div className="poster" style={posterStyle(selectedTrack)}></div>
                    <div>
                      <h3>{selectedTrack.name}</h3>
                      <p className="muted">{selectedTrack.artist?.name || selectedTrack.artist}</p>
                    </div>
                  </div>
                ) : (
                  <p className="muted">Choose a track to start logging.</p>
                )}
              </div>
              <form id="song-form" className="watch-form" onSubmit={logTrack}>
                <button type="submit" className="primary">Save log</button>
              </form>
            </div>
            {logStatus && <div className="status error">{logStatus}</div>}
          </section>
        </section>
      )}

      {view === 'listenlist' && (
        <section className="view view-watchlist active">
          <section className="rail">
            <div className="rail-header">
              <div>
                <h2>Listenlist</h2>
                <p className="muted">Songs you plan to listen to.</p>
              </div>
            </div>
            <div className="rail-track compact vertical">
              {listenlist.length === 0 && <p className="muted">No listenlist items yet.</p>}
              {listenlist.map((item, index) => (
                <article key={`listen-${item.track}-${item.artist}-${index}`} className="movie-card watch-card compact-card">
                  <div className="poster" style={posterStyle(item)}></div>
                  <div className="movie-info">
                    <h3>{item.track}</h3>
                    <p className="muted">{item.artist}</p>
                    <div className="card-actions">
                      <button
                        className="ghost"
                        type="button"
                        onClick={() =>
                          apiFetch(`/listenlist-songs/${item.id}`, { method: 'DELETE' }).then(loadListenlist)
                        }
                      >
                        Remove
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedTrack({
                            name: item.track,
                            artist: item.artist,
                            image_url: item.image_url
                          })
                          if (setView) setView('log-song')
                        }}
                      >
                        Log song
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>
        </section>
      )}

      {view === 'logged-songs' && (
        <section className="view view-logged active">
          <section className="rail">
            <div className="rail-header">
              <div>
                <h2>Logged songs</h2>
                <p className="muted">Everything you have already listened to.</p>
              </div>
            </div>
            <div className="rail-track compact vertical">
              {logs.length === 0 && <p className="muted">No logged songs yet.</p>}
              {logs.map((log, index) => (
                <article key={`log-${log.track}-${log.artist}-${index}`} className="movie-card watch-card compact-card">
                  <div
                    className="poster"
                    style={{
                      backgroundImage: log.image_url
                        ? `url(${sanitizeImageUrl(log.image_url)})`
                        : 'linear-gradient(140deg, #1b1b27, #2b3445)',
                      backgroundColor: '#1b1b27',
                      backgroundSize: 'cover',
                      backgroundPosition: 'center'
                    }}
                  ></div>
                  <div className="movie-info">
                    <h3>{log.track}</h3>
                    <p className="muted">{log.artist}</p>
                    <p className="muted">
                      Logged {log.logged_at || log.listened_at || log.created_at ? new Date(log.logged_at || log.listened_at || log.created_at).toLocaleDateString() : ''}
                    </p>
                    <div className="card-actions">
                      <button
                        type="button"
                        className="ghost"
                        onClick={() => apiFetch(`/song-logs/${log.id}`, { method: 'DELETE' }).then(loadLogs)}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>
        </section>
      )}

      {artistModalOpen && (
        <div
          className="modal open"
          onClick={(event) => {
            if (event.target.classList.contains('modal')) setArtistModalOpen(false)
          }}
        >
          <div className="modal-card">
            <button className="modal-close" onClick={() => setArtistModalOpen(false)}>×</button>
            <div className="modal-body">
              {artistModalData?.type === 'loading' && <p className="muted">Loading artist...</p>}
              {artistModalData?.type === 'error' && <p className="muted">{artistModalData.message}</p>}
              {artistModalData?.type === 'artist' && (
                <div className="detail-grid person-detail">
                  <div className="poster" style={posterStyle(artistModalData.artist)}></div>
                  <div className="detail-info">
                    <h2>{artistModalData.artist.name}</h2>
                    <p className="muted">{artistModalData.artist.tags?.tag?.[0]?.name || 'Artist'}</p>
                    <p>{artistModalData.artist.bio?.summary?.replace(/<[^>]+>/g, '') || 'No bio available.'}</p>
                    {(() => {
                      const tracks = artistModalData.tracks || []
                      const artistName = normalizeArtistName(artistModalData.artist.name || '')
                      const totalWorks = artistModalData.totalTracks || tracks.length
                      const loggedCount = new Set(
                        logs
                          .filter((log) => normalizeArtistName(log.artist || '') === artistName)
                          .map((log) => normalizeTrackName(log.track || ''))
                      ).size
                      const percent = totalWorks ? Math.round((loggedCount / totalWorks) * 100) : 0
                      return (
                        <div className="progress-card">
                          <div className="progress-header">
                            <span>Completed</span>
                            <span>{loggedCount} / {totalWorks || 0}</span>
                          </div>
                          <div className="progress-bar">
                            <div className="progress-fill" style={{ width: `${percent}%` }}></div>
                          </div>
                          <p className="muted">{percent}% of this artist's catalog logged.</p>
                        </div>
                      )
                    })()}
                    <div className="works-grid">
                      {artistModalData.tracks.map((track, index) => {
                        const key = trackKey(track)
                        const message = cardStatus[key]
                        return (
                          <div key={`artist-track-${track.mbid || track.name}-${index}`} className="work-card">
                            <div className="poster" style={posterStyle(track)}></div>
                            <span>{track.name}</span>
                            <div className="card-actions">
                              <button
                                className="ghost"
                                type="button"
                                onClick={() => {
                                  setArtistModalOpen(false)
                                  selectTrack(track)
                                }}
                              >
                                Log song
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  addToListenlist(track, key)
                                }}
                              >
                                Add to listenlist
                              </button>
                            </div>
                            {message && <div className={`status ${statusTone(message)}`}>{message}</div>}
                          </div>
                        )
                      })}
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

export default App2
