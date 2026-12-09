import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { StudioAuthGate } from './components/northbarn/StudioAuthGate';
import { StudioErrorBoundary } from './components/northbarn/StudioErrorBoundary';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StudioErrorBoundary>
    <StudioAuthGate>
      <App />
    </StudioAuthGate>
  </StudioErrorBoundary>
);
