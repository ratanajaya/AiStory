'use client';

import { useContext } from 'react';
import { ViewerContext } from '@/app/_components/GuestAccess';
import SignInToKeepLink from '@/app/_components/SignInToKeepLink';

export default function GuestSignInLink() {
  const viewer = useContext(ViewerContext);
  return viewer && viewer.kind !== 'user' ? <SignInToKeepLink className="signin">Sign in</SignInToKeepLink> : null;
}
