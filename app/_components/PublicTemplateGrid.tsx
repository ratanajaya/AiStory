'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { bookStartUrl, type BookStartResponse } from '@/lib/starterOutline';
import { presentStories, type PublicCard } from '@/lib/anthology';
import { useFetcher } from '@/components/FetcherProvider';
import { Button } from '@/components/Button';
import { Arrow } from '@/app/_components/Brand';
import Cover from '@/app/_components/Cover';

type Stories = ReturnType<typeof presentStories>;

export default function PublicTemplateGrid({ initial }: { initial: Stories | null }) {
  const [retried, setRetried] = useState<Stories | null>(null);
  const stories = initial ?? retried;
  const [retrying, setRetrying] = useState(false);
  const [index, setIndex] = useState<number | null>(null);
  const { fetcher } = useFetcher();

  async function retry() {
    setRetrying(true);
    try {
      setRetried(presentStories(await fetcher<PublicCard[]>('/api/public/templates')));
    } catch { /* Fetcher reports the failure. */ }
    finally { setRetrying(false); }
  }

  if (!stories) return <div className="empty-shelf" role="alert">
    <p>We couldn’t load the collection.</p>
    <Button variant="outline" disabled={retrying} onClick={retry}>{retrying ? 'Loading…' : 'Try again'}</Button>
  </div>;
  if (!stories.length) return <p className="empty-shelf">There are no public stories yet. Start with your own idea below.</p>;

  return <section className="showcase" aria-label="Public stories">
    {stories.map((story, position) =>
      <button key={story.templateId} className="jacket" aria-haspopup="dialog"
        aria-label={'Preview ' + story.name} onClick={() => setIndex(position)}>
        <Cover name={story.name} url={story.cover} sizes="(max-width: 759px) 95vw, (max-width: 1400px) 32vw, 420px" priority={position < 3} />
        <span className="jacket-copy">
          <span className="eyebrow">{story.genre}</span>
          <span className="jacket-title">{story.name}</span>
          <span className="hook">{story.hook}</span>
          <span className="preview-link">Preview story <Arrow /></span>
        </span>
      </button>)}
    {index !== null && stories[index] && <Preview stories={stories} index={index} select={setIndex} />}
  </section>;
}

function Preview({ stories, index, select }: { stories: Stories; index: number; select: (index: number | null) => void }) {
  const story = stories[index];
  const dialog = useRef<HTMLDialogElement>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const { fetcher } = useFetcher();
  const router = useRouter();

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  function step(by: number) {
    if (starting || stories.length < 2) return;
    setError('');
    select((index + by + stories.length) % stories.length);
  }

  async function start() {
    if (starting) return;
    setStarting(true);
    setError('');
    try {
      const result = await fetcher<BookStartResponse>('/api/public/templates/' + story.templateId + '/start', { method: 'POST', silent: true });
      router.push(bookStartUrl(result));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not start your book. Try again.');
      setStarting(false);
    }
  }

  const close = () => { if (!starting) select(null); };
  return <dialog className="story-preview" ref={dialog} aria-labelledby="preview-title"
    onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => { if (event.target === dialog.current) close(); }}
    onKeyDown={event => {
      if (event.key === 'ArrowLeft') step(-1);
      if (event.key === 'ArrowRight') step(1);
    }}>
    <div className="preview-layout">
      <button className="round-control dismiss" aria-label="Close preview" disabled={starting} onClick={close}>×</button>
      <div className="preview-art"><Cover name={story.name} url={story.cover} sizes="400px" /></div>
      <div className="preview-body">
        <div className="reading" aria-live="polite" key={story.templateId} tabIndex={0}>
          <p className="eyebrow">{story.genre} · {story.featured ? 'Sample' : 'Premise'}</p>
          <h2 id="preview-title">{story.name}</h2>
          <p className="passage">{story.sample}</p>
        </div>
        <div className="preview-actions">
          {error && <p className="w-full text-sm text-red-300" role="alert">{error}</p>}
          {stories.length > 1 && <>
            <button className="round-control rotate-180" aria-label="Previous story" disabled={starting} onClick={() => step(-1)}><Arrow /></button>
            <button className="round-control" aria-label="Next story" disabled={starting} onClick={() => step(1)}><Arrow /></button>
          </>}
          <Button className="ml-auto gap-3" disabled={starting} onClick={start}>{starting ? 'Starting…' : 'Start Book'} <Arrow /></Button>
        </div>
      </div>
    </div>
  </dialog>;
}
