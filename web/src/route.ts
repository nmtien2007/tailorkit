/** Which screen is shown, kept in the URL so that reload and Back stay where the user was. */
import { useCallback, useEffect, useState } from 'react';

export type View = number | 'bench' | 'versions';
export type Page = 'templates' | 'settings';
export type Route = { id: null; page?: Page } | { id: string; view: View | null };

function parse(hash: string): Route {
  const match = /^#\/p\/([a-z0-9_-]+)(?:\/([1-7]|bench|versions))?$/.exec(hash);
  const page = /^#\/(templates|settings)$/.exec(hash);
  if (page) return { id: null, page: page[1] as Page };
  if (!match) return { id: null };
  const view = match[2];
  return { id: match[1], view: view === 'bench' || view === 'versions' ? view : view ? Number(view) : null };
}

export function useRoute() {
  const [route, setRoute] = useState(() => parse(window.location.hash));

  useEffect(() => {
    const read = () => setRoute(parse(window.location.hash));
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);

  /** `replace` leaves no history entry. */
  const go = useCallback((hash: string, replace = false) => {
    if (!replace) window.location.hash = hash;
    else {
      window.history.replaceState(null, '', hash);
      setRoute(parse(hash));
    }
  }, []);

  return [route, go] as const;
}
