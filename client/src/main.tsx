import '@fontsource-variable/rubik'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import App from './App'
import './index.css'
import { sweepSaved } from './lib/saved'

// Data that an ended session (or another customer) saved in this browser is deleted before anything is shown.
sweepSaved()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
)
