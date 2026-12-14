import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Two-tier demo key quota & custom-domain referrer detection (before React renders)
(window as unknown as { gm_authFailure?: () => void }).gm_authFailure = () => {
  window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
};

const origError = console.error;
console.error = (...args: unknown[]) => {
  const joined = args.map((a) => String(a ?? '')).join(' ');
  if (joined.includes('RefererNotAllowedMapError')) {
    window.dispatchEvent(new CustomEvent('gmp-referer-error'));
  } else if (
    joined.includes('OverQuotaMapError') ||
    joined.includes('QuotaExceededError')
  ) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
  origError.apply(console, args);
};

createRoot(document.getElementById('root')!).render(<App />);
