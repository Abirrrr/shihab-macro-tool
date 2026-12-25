import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { getAppServices } from '../../infrastructure/runtime/services';
import { PopupApp } from '../../ui/popup/PopupApp';
import '../../ui/styles.css';

const rootElement = document.getElementById('root');
if (rootElement !== null) {
  createRoot(rootElement).render(
    <StrictMode>
      <PopupApp services={getAppServices()} />
    </StrictMode>,
  );
}
