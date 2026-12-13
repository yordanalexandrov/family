import { useEffect } from 'react';
import { loginHref } from '../lib/login';
import './SessionExpired.css';

/*
 * kiosk/TV: изтекла Cloudflare Access сесия (401 или пренасочване). Целият екран е един бутон;
 * докосване или OK на дистанционното води до входа и после обратно на същия екран.
 */
export function SessionExpired({ tv }: { tv: boolean }) {
  useEffect(() => {
    // TV: OK работи и когато фокусът не е на бутона.
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Enter' && event.target === document.body) {
        window.location.assign(loginHref());
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  return (
    <main className="session-expired">
      <button
        type="button"
        className="session-expired__button"
        // biome-ignore lint/a11y/noAutofocus: TV: единственото действие на екрана е под фокуса на дистанционното
        autoFocus
        onClick={() => window.location.assign(loginHref())}
      >
        Сесията изтече · {tv ? 'натисни OK' : 'докосни за вход'}
      </button>
    </main>
  );
}
