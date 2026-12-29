'use client';

import { useContext, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { bookStartUrl, type BookStartResponse } from '@/lib/starterOutline';
import { useFetcher } from '@/components/FetcherProvider';
import { ViewerContext } from '@/app/_components/GuestAccess';
import ReleasedBookGrid from '@/app/_components/ReleasedBookGrid';
import { Arrow } from '@/app/_components/Brand';
import Cover from '@/app/_components/Cover';
import {
  type HomepageBook, type HomepageTemplate, sortTemplatesByBookActivity, getBookActivityTimestamp,
} from './templateCardActivity';

export default function TemplateCardGrid({ children }: { children: ReactNode }) {
  const viewer = useContext(ViewerContext);
  const kind = viewer?.kind;
  const [pending, setPending] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [templates, setTemplates] = useState<HomepageTemplate[]>([]);
  const [books, setBooks] = useState<HomepageBook[]>([]);
  const [loading, setLoading] = useState(true);
  const { fetcher } = useFetcher();
  const router = useRouter();

  useEffect(() => {
    if (!kind || kind === 'visitor') {
      setBooks([]);
      setTemplates([]);
      return;
    }
    let cancelled = false;

    const fetchData = async () => {
      try {
        setLoading(true);
        setFailed(false);
        const [templatesData, booksData] = await Promise.all([
          fetcher<HomepageTemplate[]>('/api/templates?activeOnly=true', {
            errorMessage: 'Failed to fetch templates',
          }),
          fetcher<HomepageBook[]>('/api/books?activeOnly=true&select=bookId,name,templateId,updatedAt,storySegments.id', {
            errorMessage: 'Failed to fetch books',
          }),
        ]);
        if (!cancelled) {
          setTemplates(templatesData);
          setBooks(booksData);
        }
      } catch {
        if (!cancelled) setFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchData();
    return () => { cancelled = true; };
  }, [fetcher, kind]);

  const handleCreateBook = async (templateId: string) => {
    if (pending) return;
    setPending(templateId);
    try {
      const result = await fetcher<BookStartResponse>('/api/books', {
        method: 'POST',
        body: JSON.stringify({ templateId }),
        errorMessage: 'Failed to create book',
      });

      if (result?.bookId) {
        router.push(bookStartUrl(result));
      }
    } catch {
      setPending(null);
    }
  };

  const sorted = sortTemplatesByBookActivity(templates, books);
  const recent = [...books].sort((a, b) => (getBookActivityTimestamp(b) ?? 0) - (getBookActivityTimestamp(a) ?? 0));
  const hasLibrary = kind === 'guest' || kind === 'user';
  const latest = hasLibrary ? recent[0] : undefined;
  const source = latest && templates.find(item => item.templateId === latest.templateId);

  return <>
    {latest && source && <Link href={'/book/' + latest.bookId} className="resume">
      <span className="mini-cover"><Cover name={source.name} url={source.imageUrl} /></span>
      <span className="min-w-0"><span className="eyebrow">Continue writing</span>
        <strong className="block truncate">{latest.name || source.name}</strong></span>
      <Arrow />
    </Link>}
    {children}
    {hasLibrary && <section className="shelf" aria-label="Your library">
      <div className="shelf-heading"><h2>Your library</h2><Link href="/templates">Manage templates <Arrow /></Link></div>
      {loading ? <div role="status" className="skeleton h-24 rounded-xl" aria-label="Loading library" /> :
        failed ? <p role="alert">Couldn’t load your library. Refresh to try again.</p> :
        !sorted.length ? <div className="empty-shelf">Start a story above or <Link href="/templates/new">create your first template</Link>.</div> :
        sorted.map(template => {
          const items = recent.filter(book => book.templateId === template.templateId);
          return <article className="shelf-item" key={template.templateId}>
            <span className="mini-cover"><Cover name={template.name} url={template.imageUrl} /></span>
            <div className="min-w-0 flex-1">
              <h3>{template.name}</h3>
              <p className="text-sm text-muted-foreground">{items.length} {items.length === 1 ? 'book' : 'books'}</p>
              <div className="book-links">{items.slice(0, 3).map(book =>
                <Link href={'/book/' + book.bookId} key={book.bookId}>{book.name || 'Untitled'}</Link>)}
                {items.length > 3 && <Link href="/templates">+{items.length - 3} more</Link>}
              </div>
            </div>
            <div className="row-actions">
              <Link href={'/templates/' + template.templateId}>Edit template</Link>
              <button disabled={!!pending} onClick={() => handleCreateBook(template.templateId!)}>
                {pending === template.templateId ? 'Starting…' : '+ Start Book'}
              </button>
            </div>
          </article>;
        })}
    </section>}
    {kind === 'user' && <ReleasedBookGrid />}
  </>;
}
