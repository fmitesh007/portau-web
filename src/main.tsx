import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { RotateGate } from './components/RotateGate'
import './index.css'

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <RotateGate />
    <App />
  </React.StrictMode>,
)
