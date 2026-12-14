import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { FirestoreErrorBoundary } from './components/FirestoreErrorBoundary';

createRoot(document.getElementById('root')!).render(
  <FirestoreErrorBoundary>
    <App />
  </FirestoreErrorBoundary>
);
