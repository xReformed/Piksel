import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter/opsz.css'
import './index.css'
import { ColorizerApp } from './ColorizerApp.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ColorizerApp />
  </StrictMode>,
)
