import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, projectsApi } from '../api';
import type { Draft } from '../types';

let queue: Promise<void> = Promise.resolve();

/** Resolves when every save sent so far has been answered: read a project only after that. */
export const savesSettled = () => queue;

const DELAY_MS = 400;

/** Saves the draft shortly after it changes, one request at a time. */
export function useAutosave(id: string, startRevision: number, draft: Draft, savedStep: number, auto = true) {
  const text = JSON.stringify(draft);
  const revision = useRef(startRevision);
  // what the server has, or is about to get; the URL may have opened another step than the saved one
  const sent = useRef<string | null>(null);
  sent.current ??= JSON.stringify({ ...draft, step: savedStep });
  const waiting = useRef<string | null>(null); // not yet saved
  const stopped = useRef(false);
  const automatic = useRef(auto);
  automatic.current = auto;
  const [dirty, setDirty] = useState(false); // shown only when saving is left to the user
  const [error, setError] = useState<ApiError | null>(null);

  /** Resolves to false when something is still not saved. */
  const flush = useCallback(() => {
    queue = queue.then(async () => {
      const next = waiting.current;
      if (next === null || stopped.current) return;
      const before = sent.current;
      sent.current = next;
      try {
        revision.current = (await projectsApi.saveDraft(id, revision.current, JSON.parse(next) as Draft)).revision;
        if (waiting.current === next) {
          waiting.current = null;
          setDirty(false);
        }
        setError(null);
      } catch (e) {
        sent.current = before;
        stopped.current = (e as ApiError).status === 409; // somebody else's work must not be overwritten
        setError(e as ApiError);
      }
    });
    return queue.then(() => waiting.current === null);
  }, [id]);

  useEffect(() => {
    if (text === sent.current) {
      waiting.current = null;
      setDirty(false);
      return;
    }
    waiting.current = text;
    setDirty(true);
    if (!auto) return;
    const timer = setTimeout(flush, DELAY_MS);
    return () => clearTimeout(timer);
  }, [text, flush, auto]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (waiting.current !== null) {
        if (automatic.current) void flush();
        e.preventDefault();
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      // leaving the project
      if (automatic.current || waiting.current === null || window.confirm('Save your unsaved changes to this project?')) void flush();
    };
  }, [flush]);

  const savedRevision = useCallback(() => revision.current, []);

  return { error, flush, savedRevision, dirty };
}
