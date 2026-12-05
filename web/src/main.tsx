import { createRoot } from 'react-dom/client'
import { init } from './api'
import App from './App'
import './styles.css'
import './panels'

init().then(() => createRoot(document.getElementById('root')!).render(<App />))
