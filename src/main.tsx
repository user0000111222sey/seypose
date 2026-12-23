import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {ErrorBoundary, Fallback} from './ui/ErrorBoundary.tsx';
import './index.css';

// three.js needs WebGL 2; without it the studio cannot start at all.
const hasWebGL = Boolean(document.createElement('canvas').getContext('webgl2'));

createRoot(document.getElementById('root')!).render(
  hasWebGL ? (
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  ) : (
    <Fallback
      title="WebGL 2 is not available"
      detail="FigureStudio needs WebGL 2. Turn on hardware acceleration in your browser settings, or try an up-to-date Chrome, Edge, Firefox or Safari."
    />
  ),
);
