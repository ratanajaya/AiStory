import Link from 'next/link';
import { Suspense } from 'react';
import { Brand, Quill, Arrow } from '@/app/_components/Brand';
import TemplateCardGrid from '@/app/_components/TemplateCardGrid';
import PublicTemplateGrid from '@/app/_components/PublicTemplateGrid';
import OpenKeyGuideButton from '@/app/_components/OpenKeyGuideButton';
import GuestSignInLink from '@/app/_components/GuestSignInLink';
import { getPublicTemplates } from '@/lib/publicTemplates';
import { presentStories } from '@/lib/anthology';

export const dynamic = 'force-dynamic';

async function Collection() {
  const cards = await getPublicTemplates().catch(() => null);
  return <PublicTemplateGrid initial={cards && presentStories(cards)} />;
}

export default function Home() {
  return (
    <main className="anthology">
      <header className="masthead">
        <Brand />
        <nav aria-label="Getting started">
          <Link href="/templates/new"><Quill />Create Template</Link>
          <GuestSignInLink />
        </nav>
      </header>
      <div className="collection">
        <TemplateCardGrid>
          <section className="invitation">
            <h1>Every story begins <em>with a choice.</em></h1>
            <p>Choose a world. Shape what happens next. <span>Interactive fiction powered by AI.</span></p>
          </section>
          <Suspense fallback={<div className="showcase" aria-label="Loading stories" aria-busy="true">
            {[1, 2, 3].map(key => <div className="jacket skeleton" key={key} />)}
          </div>}>
            <Collection />
          </Suspense>
          <div className="create-invite">
            <span>Have a story of your own?</span>
            <Link href="/templates/new">Create a template <Arrow /></Link>
          </div>
        </TemplateCardGrid>
        <footer><OpenKeyGuideButton /></footer>
      </div>
    </main>
  );
}
