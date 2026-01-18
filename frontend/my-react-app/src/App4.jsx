import { useRef, useState } from 'react'

const API_BASE = 'http://localhost:8000'

const App4 = ({ setView }) => {
  const [listening, setListening] = useState(false)
  const [status, setStatus] = useState('')
  const [result, setResult] = useState(null)
  const recorderRef = useRef(null)
  const chunksRef = useRef([])

  const stopRecording = () => {
    const recorder = recorderRef.current
    if (!recorder || recorder.state === 'inactive') return
    recorder.stop()
  }

  const startRecording = async () => {
    setStatus('')
    setResult(null)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const recorder = new MediaRecorder(stream)
      recorderRef.current = recorder
      chunksRef.current = []

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data)
        }
      }

      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop())
        setListening(false)
        setStatus('Identifying...')
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' })
        const formData = new FormData()
        formData.append('file', blob, 'whatsong.webm')
        try {
          const response = await fetch(`${API_BASE}/shazam/recognize`, {
            method: 'POST',
            body: formData
          })
          if (!response.ok) {
            const text = await response.text()
            throw new Error(text || 'Recognition failed')
          }
          const data = await response.json()
          if (!data.track) {
            setStatus('No match found. Try again.')
            return
          }
          setResult({
            title: data.track.title,
            artist: data.track.subtitle,
            imageUrl: data.track.image_url || '',
            logged: data.logged,
            alreadyLogged: data.already_logged
          })
          if (data.logged) {
            setStatus('Logged to WhatLog.')
          } else if (data.already_logged) {
            setStatus('Already logged in WhatLog.')
          } else {
            setStatus('Detected.')
          }
        } catch (error) {
          setStatus(error.message)
        }
      }

      recorder.start()
      setListening(true)
      setStatus('Listening...')
      window.setTimeout(() => {
        stopRecording()
      }, 7000)
    } catch (error) {
      setStatus(error.message)
      setListening(false)
    }
  }

  const onMainButton = () => {
    if (listening) {
      stopRecording()
      return
    }
    startRecording()
  }

  return (
    <section className="view view-whatsong active">
      <section className="hero hero-whatsong">
        <div className="hero-overlay"></div>
        <div className="hero-content">
          <p className="eyebrow">WhatSong</p>
          <h1>Tap to capture what is playing.</h1>
          <p className="lead">Listen for a few seconds and we will log it to WhatLog.</p>
          <div className="hero-actions">
            <button className="ghost" onClick={() => setView && setView('hub')}>Back to What</button>
          </div>
        </div>
        <div className="hero-card">
          <div className="hero-card-header">
            <h2>Now Listening</h2>
            <p className="muted">{listening ? 'Listening...' : 'Ready'}</p>
          </div>
          <div className="hero-feature-body">
            <button className={`listen-button ${listening ? 'active' : ''}`} onClick={onMainButton}>
              {listening ? 'Stop' : 'Listen'}
            </button>
            {status && <p className="muted">{status}</p>}
          </div>
        </div>
      </section>

      <section className="panel whatsong-panel">
        <div className="panel-header">
          <h2>Detected</h2>
          <p className="muted">We will auto-log matches to your song log.</p>
        </div>
        {result ? (
          <div className="whatsong-result">
            {result.imageUrl && (
              <div
                className="whatsong-cover"
                style={{ backgroundImage: `url(${result.imageUrl})` }}
              ></div>
            )}
            <h3>{result.title}</h3>
            <p className="muted">{result.artist}</p>
            <p className="muted">
              {result.logged ? 'Logged to WhatLog.' : result.alreadyLogged ? 'Already logged.' : 'Detected only.'}
            </p>
          </div>
        ) : (
          <p className="muted">No match yet. Tap listen to start.</p>
        )}
      </section>
    </section>
  )
}

export default App4
