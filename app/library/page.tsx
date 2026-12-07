import type { Metadata } from 'next';
import { Library } from './library.tsx';
import '../flows/flows.css';

export const metadata: Metadata = { title: 'Library · Lamproom' };

/** `lamproom/library`: the app-wide skills library. Everything on it loads in the browser, from /api/library. */
export default function LibraryPage() {
  return <Library />;
}
