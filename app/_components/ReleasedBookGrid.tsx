'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useFetcher } from '@/components/FetcherProvider';
import Cover from '@/app/_components/Cover';
interface ReleaseCard { releaseId: string; title: string; releasedAt: string; segmentCount: number; audioParts: number; expectedAudioParts: number }
export default function ReleasedBookGrid() {
  const { fetcher } = useFetcher(); const [books, setBooks] = useState<ReleaseCard[]>([]); const [error, setError] = useState(false);
  useEffect(() => {
    let cancelled = false;
    fetcher<ReleaseCard[]>('/api/released-books', { silent: true }).then(data => { if (!cancelled) setBooks(data); }).catch((cause: { statusCode?: number }) => {
      if (!cancelled && cause.statusCode !== 401 && cause.statusCode !== 403) setError(true);
    });
    return () => { cancelled = true; };
  }, [fetcher]);
  if (!error && !books.length) return null;
  return <section aria-label="Released Books" className="shelf">
    <div className="shelf-heading"><h2>Released books</h2></div>
    {error ? <p role="alert">Could not load released books. Refresh to retry.</p> :
      <div className="grid gap-4 md:grid-cols-2">{books.map(book =>
        <Link className="shelf-item" key={book.releaseId} href={'/released-books/' + book.releaseId}>
          <span className="mini-cover"><Cover name={book.title} /></span>
          <div className="min-w-0 flex-1">
            <h3>{book.title}</h3>
            <p className="text-sm text-muted-foreground">{new Date(book.releasedAt).toLocaleDateString()} · {book.segmentCount} segments · {book.audioParts}/{book.expectedAudioParts} audio parts</p>
          </div>
        </Link>)}</div>}
  </section>;
}
