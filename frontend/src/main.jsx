import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'
import { initFont } from './utils/appFont'

initFont()

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)

// A home-screen app stays open for days and kept running the build it was
// opened with, never the one deployed since. On coming back to it, compare
// this page's script with the live index.html's; a new build -> reload.
const builtWith = [...document.scripts].map((x) => x.src).find((src) => /\/assets\/index-[^/]+\.js/.test(src))
async function reloadIfNewBuild() {
  if (!builtWith || document.visibilityState !== 'visible') return
  try {
    const html = await (await fetch('/', { cache: 'no-store' })).text()
    const live = /\/assets\/index-[^"']+\.js/.exec(html)?.[0]
    if (live && !builtWith.endsWith(live)) window.location.reload()
  } catch { /* offline: carry on with this one */ }
}
document.addEventListener('visibilitychange', reloadIfNewBuild)
window.addEventListener('focus', reloadIfNewBuild)
