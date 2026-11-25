'use client';
import { useEffect, useRef, useState } from 'react';

export default function PairPage() {
  const started = useRef(false);
  const [status, setStatus] = useState('Open the private link printed in your reader terminal.');
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const code = window.location.hash.slice(1);
    // Fragments never reach the server or its logs; erase before loading private content.
    window.history.replaceState(null, '', '/pair');
    if (!code) return;
    setStatus('Connecting to your private library…');
    void fetch('/api/owner/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) })
      .then(async response => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || 'Unable to pair this browser.');
        window.location.replace('/');
      }).catch(error => setStatus(error instanceof Error ? error.message : 'Unable to pair this browser.'));
  }, []);
  return <main style={{ maxWidth: 480, margin: '14vh auto', padding: '2rem', lineHeight: 1.6 }}>
    <h1>Your private reader</h1>
    <p role="status">{status}</p>
    <p>Need a fresh link? In the reader folder run <code>npm run owner -- pair</code>, then open the link on this computer.</p>
    <p>After pairing, this browser remembers your library for 30 days.</p>
  </main>;
}
