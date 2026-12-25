import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { getAppServices } from '../../infrastructure/runtime/services';
import { ManagerApp } from '../../ui/manager/ManagerApp';
import '../../ui/styles.css';

const rootElement = document.getElementById('root');
if (rootElement !== null) {
  createRoot(rootElement).render(
    <StrictMode>
      <ManagerApp services={getAppServices()} />
    </StrictMode>,
  );
}
