import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { getAppServices } from '../../infrastructure/runtime/services';
import { QuickAddApp } from '../../ui/quick-add/QuickAddApp';
import '../../ui/styles.css';

const rootElement = document.getElementById('root');
if (rootElement !== null) {
  createRoot(rootElement).render(
    <StrictMode>
      <QuickAddApp services={getAppServices()} />
    </StrictMode>,
  );
}
