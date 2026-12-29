'use client';

import Image from 'next/image';
import { useState } from 'react';
import { coverSource } from '@/lib/anthology';

export default function Cover({ name, url, sizes = '80px', priority = false }: {
  name: string; url?: string | null; sizes?: string; priority?: boolean;
}) {
  const [failed, setFailed] = useState<string>();
  const src = coverSource(url);
  const tone = [...name].reduce((total, c) => total + c.charCodeAt(0), 0) % 4;
  if (src && failed !== src && (src.startsWith('/covers/') || src.startsWith('https://storage.googleapis.com/'))) {
    return <Image src={src} alt="" fill sizes={sizes} priority={priority} className="cover-image"
      onError={() => setFailed(src)} />;
  }
  return <span aria-hidden="true" className={'engraving engraving-' + tone}><span /></span>;
}
