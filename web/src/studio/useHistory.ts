import { useEffect, useRef, useState } from 'react';

/** Undo and redo for a value owned elsewhere: every change to it is remembered, whoever made it. */
export function useHistory<T>(value: T, onChange: (v: T) => void) {
  const [{ past, future }, setStacks] = useState<{ past: T[]; future: T[] }>({ past: [], future: [] });
  const seen = useRef(value);

  useEffect(() => {
    if (value === seen.current) return;
    const before = seen.current;
    seen.current = value;
    setStacks((s) => ({ past: [...s.past, before], future: [] }));
  }, [value]);

  const go = (target: T, stacks: { past: T[]; future: T[] }) => {
    seen.current = target; // going back or forth is not a new change
    setStacks(stacks);
    onChange(target);
  };

  return {
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    undo: () => past.length && go(past[past.length - 1], { past: past.slice(0, -1), future: [value, ...future] }),
    redo: () => future.length && go(future[0], { past: [...past, value], future: future.slice(1) }),
  };
}
