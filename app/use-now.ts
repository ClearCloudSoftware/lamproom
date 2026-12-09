'use client';
import { useEffect, useState } from 'react';

/** The time in ms, ticking every `intervalMs` while `active`; frozen at its last value otherwise. */
export function useNow(intervalMs: number, active: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs, active]);
  return now;
}
