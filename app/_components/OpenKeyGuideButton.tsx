'use client';

import { useContext } from 'react';
import { ViewerContext } from '@/app/_components/GuestAccess';

export default function OpenKeyGuideButton() {
  const viewer = useContext(ViewerContext);
  if (!viewer || viewer.isAdmin) return null;
  return <button className="key-link" onClick={() => window.dispatchEvent(new Event('aistory:keys'))}>Use your own API key</button>;
}
