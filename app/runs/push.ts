'use client';
import { useEffect, useEffectEvent, useState } from 'react';

/** Calls `onChange` on each message of the event stream at `url` (the stream sends one on connecting); true while the stream is down. */
export function usePush(url: string, onChange: () => void): boolean {
  const [lost, setLost] = useState(false);
  const change = useEffectEvent(onChange);
  useEffect(() => {
    const es = new EventSource(url);
    es.onopen = () => setLost(false);
    es.onerror = () => setLost(true); // EventSource reconnects by itself; the first change it sends catches up
    es.onmessage = () => change();
    return () => es.close();
  }, [url]);
  return lost;
}
