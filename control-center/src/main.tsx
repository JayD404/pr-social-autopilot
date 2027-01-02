import { createRoot } from 'react-dom/client'
import './style.css'
import Identity from './Identity.tsx'
import '@fontsource-variable/dm-sans'
import './dashboard.css'
import './cards.css'

createRoot(document.getElementById('root')!).render(<Identity />)
