import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './style.css';
import './basket.css';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode><App /></React.StrictMode>,
);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((error: unknown) => {
      console.warn('BUYWISE offline shell could not be installed.', error);
    });
  });
}
