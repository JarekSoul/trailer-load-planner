import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { installFlushOnExit } from '@infrastructure/index';
import { App } from './App';
import './index.css';

// Lo pendiente de guardar se escribe al cerrar/recargar la pestaña o al ocultarla.
installFlushOnExit(window);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
