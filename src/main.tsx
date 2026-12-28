import 'maplibre-gl/dist/maplibre-gl.css'; import '@fontsource/b612/400.css'; import '@fontsource/b612/700.css'; import '@fontsource/libre-caslon-display/400.css'; import './ui/app.css';
import { createRoot } from 'react-dom/client'; import { App } from './ui/App';
createRoot(document.getElementById('root')!).render(<App />);
