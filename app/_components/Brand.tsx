import Image from 'next/image';
import Link from 'next/link';

export function Brand() {
  return <Link href="/" className="wordmark"><Image alt="" src="/logo.svg" width={42} height={42} />AI Story</Link>;
}

export function Arrow() {
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M3 12h17m-7-7 7 7-7 7" /></svg>;
}

export function Quill() {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="m3 21 12-12M6 18c-1-4 1-8 4-11 3-3 8-4 11-4 0 3-1 7-3 10l-5 1 2 2c-3 2-6 2-9 2Z" /></svg>;
}
