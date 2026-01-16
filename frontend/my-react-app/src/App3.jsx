import { useEffect, useMemo, useRef, useState } from 'react'

const API_BASE = 'http://localhost:8000'
const COVER_BASE = 'https://covers.openlibrary.org/b/id/'
const AUTHOR_COVER_BASE = 'https://covers.openlibrary.org/a/olid/'

const coverUrl = (coverId) => (coverId ? `${COVER_BASE}${coverId}-L.jpg` : '')
const authorPhotoUrl = (authorKey) => (authorKey ? `${AUTHOR_COVER_BASE}${authorKey}-M.jpg` : '')

const normalizeBook = (item) => {
  const key = item?.key || item?.work?.key || ''
  const title = item?.title || item?.work?.title || ''
  const author =
    item?.author_name?.[0] ||
    item?.authors?.[0]?.name ||
    item?.author ||
    ''
  const authorKey =
    item?.author_key?.[0] ||
    item?.authors?.[0]?.key ||
    ''
  const coverId =
    item?.cover_i ||
    item?.cover_id ||
    item?.covers?.[0] ||
    null

  return {
    ol_key: key,
    title,
    author,
    author_key: authorKey,
    cover_id: coverId,
    first_publish_year: item?.first_publish_year || item?.first_publish_date || ''
  }
}

const coverStyle = (book) => {
  const url = coverUrl(book?.cover_id)
  return url
    ? { backgroundImage: `url(${url})`, backgroundColor: '#1b1b27' }
    : { backgroundImage: 'linear-gradient(140deg, #1b1b27, #2b3445)', backgroundColor: '#1b1b27' }
}

const authorPhotoStyle = (author) => {
  const key = author?.key || ''
  const url = authorPhotoUrl(key.replace('/authors/', ''))
  return url
    ? { backgroundImage: `url(${url})`, backgroundColor: '#1b1b27' }
    : { backgroundImage: 'linear-gradient(140deg, #1b1b27, #2b3445)', backgroundColor: '#1b1b27' }
}

const statusTone = (message = '') => (/already|error|failed/i.test(message) ? 'error' : 'success')

const bookKey = (book) => book?.ol_key || `${book?.title || 'book'}-${book?.author || 'unknown'}`

const authorIdFromKey = (key) => {
  if (!key) return ''
  return key.replace('/authors/', '')
}

const normalizeAuthor = (book) => {
  const name = book?.author || ''
  const key = authorIdFromKey(book?.author_key || '')
  if (!name || !key) return null
  return { name, key }
}

const App3 = ({ view, setView }) => {
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState([])
  const [trendingBooks, setTrendingBooks] = useState([])
  const [topBooks, setTopBooks] = useState([])
  const [selectedBook, setSelectedBook] = useState(null)
  const [aiOpen, setAiOpen] = useState(false)
  const [aiMessages, setAiMessages] = useState([
    { role: 'bot', text: 'Ask BookBuddy for something to read.' }
  ])
  const [aiPrompt, setAiPrompt] = useState('')
  const [authorModalOpen, setAuthorModalOpen] = useState(false)
  const [authorModalData, setAuthorModalData] = useState(null)
  const [booklist, setBooklist] = useState([])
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

  const loadHome = async () => {
    try {
      const [trend, top] = await Promise.all([
        apiFetch('/openlibrary/trending/daily'),
        apiFetch('/openlibrary/subject/fantasy?limit=12')
      ])
      setTrendingBooks((trend?.works || trend?.entries || []).map(normalizeBook))
      setTopBooks((top?.works || []).map(normalizeBook))
    } catch (error) {
      setStatus(error.message)
    }
  }

  const loadBooklist = async () => {
    try {
      const items = await apiFetch('/booklist')
      setBooklist(items || [])
    } catch (_) {
      setBooklist([])
    }
  }

  const loadLogs = async () => {
    try {
      const items = await apiFetch('/book-logs')
      setLogs(items || [])
    } catch (_) {
      setLogs([])
    }
  }

  useEffect(() => {
    loadHome()
    loadBooklist()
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
      const data = await apiFetch(`/openlibrary/search?query=${encodeURIComponent(searchQuery.trim())}`)
      const docs = Array.isArray(data?.docs) ? data.docs : []
      setSearchResults(docs.map(normalizeBook))
    } catch (error) {
      setStatus(error.message)
      setSearchResults([])
    }
  }

  const isInBooklist = (book) => booklist.some((item) => item.ol_key === book.ol_key)
  const isLogged = (book) => logs.some((item) => item.ol_key === book.ol_key)

  const selectBook = (book) => {
    setSelectedBook(book)
    if (setView) setView('log-book')
  }

  const addToBooklist = async (book, key) => {
    if (isLogged(book)) {
      setCardStatusFor(key, 'Book already logged.')
      return
    }
    if (isInBooklist(book)) {
      setCardStatusFor(key, 'Already in booklist.')
      return
    }
    try {
      await apiFetch('/booklist', {
        method: 'POST',
        body: JSON.stringify({
          ol_key: book.ol_key,
          title: book.title,
          author: book.author || null,
          cover_id: book.cover_id || null
        })
      })
      await loadBooklist()
      setCardStatusFor(key, 'Added to booklist.')
    } catch (error) {
      setCardStatusFor(key, error.message)
    }
  }

  const logBook = async (event) => {
    event.preventDefault()
    setLogStatus('')
    if (!selectedBook) return
    if (isLogged(selectedBook)) {
      setLogStatus('Book already logged.')
      return
    }
    await apiFetch('/book-logs', {
      method: 'POST',
      body: JSON.stringify({
        ol_key: selectedBook.ol_key,
        title: selectedBook.title,
        author: selectedBook.author || null,
        cover_id: selectedBook.cover_id || null
      })
    })
    const toRemove = booklist.find((item) => item.ol_key === selectedBook.ol_key)
    if (toRemove?.id) {
      await apiFetch(`/booklist/${toRemove.id}`, { method: 'DELETE' })
      await loadBooklist()
    }
    await loadLogs()
    if (setView) setView('logged-books')
  }

  const sendAi = async (event) => {
    event.preventDefault()
    if (!aiPrompt.trim()) return
    const prompt = aiPrompt.trim()
    setAiPrompt('')
    setAiMessages((prev) => [...prev, { role: 'user', text: prompt }, { role: 'bot', text: 'Thinking...' }])
    try {
      const data = await apiFetch('/ai/book-recommend', {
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

  const openAuthorDetail = async (author) => {
    if (!author?.key) return
    setAuthorModalOpen(true)
    setAuthorModalData({ type: 'loading' })
    try {
      const [info, works] = await Promise.all([
        apiFetch(`/openlibrary/authors/${author.key}`),
        apiFetch(`/openlibrary/authors/${author.key}/works?limit=12`)
      ])
      const items = Array.isArray(works?.entries) ? works.entries : []
      setAuthorModalData({
        type: 'author',
        author: info,
        works: items.map(normalizeBook),
        totalWorks: Number.isFinite(works?.size) ? works.size : items.length
      })
    } catch (error) {
      setAuthorModalData({ type: 'error', message: error.message })
    }
  }

  const featuredBook = useMemo(() => trendingBooks[0] || null, [trendingBooks])
  const authorsSource = searchResults.length ? searchResults : [...trendingBooks, ...topBooks]
  const authors = useMemo(() => {
    const seen = new Set()
    const list = []
    for (const book of authorsSource) {
      const author = normalizeAuthor(book)
      if (!author || seen.has(author.key)) continue
      seen.add(author.key)
      list.push(author)
      if (list.length >= 12) break
    }
    return list
  }, [authorsSource])

  return (
    <div className="view view-books active">
      {(view === 'books' || !view) && (
        <section className="view view-books active">
          <section className="hero hero-book">
            <div className="hero-overlay"></div>
            <div className="hero-shelf"></div>
            <div className="hero-content">
              <p className="eyebrow">Reading Shelf</p>
              <h1>Keep a shelf that feels personal</h1>
              <p className="lead">Log the books you finish, collect a future stack, and follow authors you love.</p>
              <div className="hero-actions">
                <button
                  className="primary"
                  onClick={() => {
                    if (featuredBook) selectBook(featuredBook)
                  }}
                >
                  Log a read
                </button>
                <button className="ghost" onClick={() => setView && setView('booklist')}>
                  Open booklist
                </button>
              </div>
            </div>
            <div className="hero-card">
              <div className="hero-card-header">
                <h2>Staff pick</h2>
                <p className="muted">From Open Library</p>
              </div>
              <div className="hero-feature-body">
                {featuredBook ? (
                  <>
                    <h3>{featuredBook.title}</h3>
                    <p className="muted">{featuredBook.author || 'Unknown author'}</p>
                    <button className="primary" onClick={() => selectBook(featuredBook)}>
                      Start reading
                    </button>
                  </>
                ) : (
                  <p className="muted">Loading a highlight...</p>
                )}
              </div>
            </div>
            {status && <div className="status success">{status}</div>}
          </section>

          <div className="ai-fab" onClick={() => setAiOpen(true)}>Ask BookBuddy</div>
          <div className={`ai-panel ${aiOpen ? 'open' : ''}`}>
            <div className="ai-header">
              <div>
                <h3>BookBuddy</h3>
              </div>
              <button className="ghost" onClick={() => setAiOpen(false)}>×</button>
            </div>
            <div className="ai-chat">
              {aiMessages.map((msg, index) => (
                <div key={`book-msg-${index}`} className={`ai-msg ${msg.role}`}>{msg.text}</div>
              ))}
            </div>
            <form className="ai-form" onSubmit={sendAi}>
              <input
                type="text"
                name="prompt"
                value={aiPrompt}
                onChange={(event) => setAiPrompt(event.target.value)}
                placeholder="e.g. fast sci-fi, cozy mystery"
              />
              <button type="submit" className="primary">Send</button>
            </form>
          </div>

          <section className="rail">
            <div className="rail-header">
              <div>
                <h2>Search</h2>
                <p className="muted">Find a book by title or author.</p>
              </div>
              <form id="book-search-form" className="search-form" onSubmit={onSearch}>
                <input
                  type="text"
                  name="query"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Search for a book..."
                  required
                />
                <button type="submit">Search</button>
              </form>
            </div>
            <div className="rail-track">
              {searchResults.length === 0 && <p className="muted">No results yet.</p>}
              {searchResults.map((book, index) => {
                const key = bookKey(book)
                const message = cardStatus[key]
                return (
                  <article key={`book-${book.ol_key}-${index}`} className="movie-card">
                    <div className="poster" style={coverStyle(book)}></div>
                    <div className="movie-info">
                      <h3>{book.title}</h3>
                      <p className="muted">{book.author || 'Unknown author'}</p>
                      <div className="card-actions">
                        <button
                          className="ghost"
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation()
                            selectBook(book)
                          }}
                        >
                          Log book
                        </button>
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation()
                            addToBooklist(book, key)
                          }}
                        >
                          Add to booklist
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
                <h2>Trending now</h2>
                <p className="muted">What readers are picking up this week.</p>
              </div>
            </div>
            <div className="rail-track">
              {trendingBooks.map((book, index) => {
                const key = bookKey(book)
                const message = cardStatus[key]
                return (
                  <article key={`trend-${book.ol_key}-${index}`} className="movie-card">
                    <div className="poster" style={coverStyle(book)}></div>
                    <div className="movie-info">
                      <h3>{book.title}</h3>
                      <p className="muted">{book.author || 'Unknown author'}</p>
                      <div className="card-actions">
                        <button
                          className="ghost"
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation()
                            selectBook(book)
                          }}
                        >
                          Log book
                        </button>
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation()
                            addToBooklist(book, key)
                          }}
                        >
                          Add to booklist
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
                <h2>Fantasy favorites</h2>
                <p className="muted">Immersive reads with big worlds.</p>
              </div>
            </div>
            <div className="rail-track">
              {topBooks.map((book, index) => {
                const key = bookKey(book)
                const message = cardStatus[key]
                return (
                  <article key={`top-${book.ol_key}-${index}`} className="movie-card">
                    <div className="poster" style={coverStyle(book)}></div>
                    <div className="movie-info">
                      <h3>{book.title}</h3>
                      <p className="muted">{book.author || 'Unknown author'}</p>
                      <div className="card-actions">
                        <button
                          className="ghost"
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation()
                            selectBook(book)
                          }}
                        >
                          Log book
                        </button>
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation()
                            addToBooklist(book, key)
                          }}
                        >
                          Add to booklist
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
                <h2>Authors</h2>
                <p className="muted">Tap an author to see their works.</p>
              </div>
            </div>
            <div className="rail-track">
              {authors.length === 0 && <p className="muted">No authors yet.</p>}
              {authors.map((author, index) => (
                <article
                  key={`author-${author.key}-${index}`}
                  className="movie-card watch-card compact-card"
                  onClick={() => openAuthorDetail(author)}
                >
                  <div className="poster" style={authorPhotoStyle(author)}></div>
                  <div className="movie-info">
                    <h3>{author.name}</h3>
                    <p className="muted">Author</p>
                  </div>
                </article>
              ))}
            </div>
          </section>
        </section>
      )}

      {view === 'log-book' && (
        <section className="view view-log active">
          <section className="panel" id="book-log-panel">
            <div className="panel-header">
              <h2>Log a book</h2>
              <p className="muted">Add a reading entry the moment you finish it.</p>
            </div>
            <div className="watch-content">
              <div className="watch-movie" id="selected-book">
                {selectedBook ? (
                  <div className="selected">
                    <div className="poster" style={coverStyle(selectedBook)}></div>
                    <div>
                      <h3>{selectedBook.title}</h3>
                      <p className="muted">{selectedBook.author || 'Unknown author'}</p>
                    </div>
                  </div>
                ) : (
                  <p className="muted">Choose a book to start logging.</p>
                )}
              </div>
              <form id="book-form" className="watch-form" onSubmit={logBook}>
                <button type="submit" className="primary">Save log</button>
              </form>
            </div>
            {logStatus && <div className="status error">{logStatus}</div>}
          </section>
        </section>
      )}

      {view === 'booklist' && (
        <section className="view view-watchlist active">
          <section className="rail">
            <div className="rail-header">
              <div>
                <h2>Booklist</h2>
                <p className="muted">Books you plan to read.</p>
              </div>
            </div>
            <div className="rail-track compact vertical">
              {booklist.length === 0 && <p className="muted">No booklist items yet.</p>}
              {booklist.map((item, index) => (
                <article key={`booklist-${item.id}-${index}`} className="movie-card watch-card compact-card">
                  <div className="poster" style={coverStyle(item)}></div>
                  <div className="movie-info">
                    <h3>{item.title}</h3>
                    <p className="muted">{item.author || 'Unknown author'}</p>
                    <div className="card-actions">
                      <button
                        className="ghost"
                        type="button"
                        onClick={() => apiFetch(`/booklist/${item.id}`, { method: 'DELETE' }).then(loadBooklist)}
                      >
                        Remove
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedBook({
                            ol_key: item.ol_key,
                            title: item.title,
                            author: item.author,
                            cover_id: item.cover_id
                          })
                          if (setView) setView('log-book')
                        }}
                      >
                        Log book
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>
        </section>
      )}

      {view === 'logged-books' && (
        <section className="view view-logged active">
          <section className="rail">
            <div className="rail-header">
              <div>
                <h2>Logged books</h2>
                <p className="muted">Everything you have already read.</p>
              </div>
            </div>
            <div className="rail-track compact vertical">
              {logs.length === 0 && <p className="muted">No logged books yet.</p>}
              {logs.map((log, index) => (
                <article key={`book-log-${log.id}-${index}`} className="movie-card watch-card compact-card">
                  <div className="poster" style={coverStyle(log)}></div>
                  <div className="movie-info">
                    <h3>{log.title}</h3>
                    <p className="muted">{log.author || 'Unknown author'}</p>
                    <p className="muted">
                      Logged {log.created_at ? new Date(log.created_at).toLocaleDateString() : ''}
                    </p>
                    <div className="card-actions">
                      <button
                        type="button"
                        className="ghost"
                        onClick={() => apiFetch(`/book-logs/${log.id}`, { method: 'DELETE' }).then(loadLogs)}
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

      {authorModalOpen && (
        <div
          className="modal open"
          onClick={(event) => {
            if (event.target.classList.contains('modal')) setAuthorModalOpen(false)
          }}
        >
          <div className="modal-card">
            <button className="modal-close" onClick={() => setAuthorModalOpen(false)}>×</button>
            <div className="modal-body">
              {authorModalData?.type === 'loading' && <p className="muted">Loading author...</p>}
              {authorModalData?.type === 'error' && <p className="muted">{authorModalData.message}</p>}
              {authorModalData?.type === 'author' && (
                <div className="detail-grid person-detail">
                  <div className="poster" style={authorPhotoStyle(authorModalData.author)}></div>
                  <div className="detail-info">
                    <h2>{authorModalData.author.name}</h2>
                    <p className="muted">{authorModalData.author.personal_name || 'Author'}</p>
                    <p>{authorModalData.author.bio?.value || authorModalData.author.bio || 'No bio available.'}</p>
                    {(() => {
                      const authorName = (authorModalData.author.name || '').trim().toLowerCase()
                      const totalWorks = authorModalData.totalWorks || 0
                      const loggedCount = logs.reduce((count, log) => {
                        const logAuthor = (log.author || '').trim().toLowerCase()
                        return logAuthor === authorName ? count + 1 : count
                      }, 0)
                      const percent = totalWorks ? Math.round((loggedCount / totalWorks) * 100) : 0
                      return (
                        <div className="progress-card">
                          <div className="progress-header">
                            <span>Completed</span>
                            <span>{loggedCount} / {totalWorks}</span>
                          </div>
                          <div className="progress-bar">
                            <div className="progress-fill" style={{ width: `${percent}%` }}></div>
                          </div>
                          <p className="muted">{percent}% of this author’s catalog logged.</p>
                        </div>
                      )
                    })()}
                    <div className="works-grid">
                      {authorModalData.works.map((work, index) => (
                        <button
                          key={`author-work-${work.ol_key}-${index}`}
                          className="work-card"
                          onClick={() => {
                            setAuthorModalOpen(false)
                            selectBook(work)
                          }}
                        >
                          <div className="poster" style={coverStyle(work)}></div>
                          <span>{work.title}</span>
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

export default App3
