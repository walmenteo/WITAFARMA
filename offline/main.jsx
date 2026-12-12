import React from 'react';
import { createRoot } from 'react-dom/client';
import OfflineViewer from '../src/OfflineViewer';
import '../src/styles.css';
import './offline.css';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <OfflineViewer />
  </React.StrictMode>
);
