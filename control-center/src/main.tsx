import { createRoot } from 'react-dom/client'
import './style.css'
import App from './App.tsx'
import '@fontsource-variable/dm-sans'
import './dashboard.css'
import './cards.css'

createRoot(document.getElementById('root')!).render(<App />)
