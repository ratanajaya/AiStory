'use client';

import { useEffect, useState } from 'react';

/**
 * Text generations left on the actor's trial while text generation is trial
 * funded; null when it is not (a personal key, a full account or an admin);
 * undefined until the viewer has loaded.
 */
export default function useTrialRemaining(open: boolean) {
  const [remaining, setRemaining] = useState<number | null | undefined>(undefined);
  useEffect(() => {
    if (!open) return;
    let active = true;
    fetch('/api/viewer')
      .then((response) => response.json())
      .then((viewer) => {
        if (!active) return;
        setRemaining(!viewer?.isAdmin && viewer?.textFunding === 'trial' && typeof viewer?.remaining?.text === 'number'
          ? viewer.remaining.text
          : null);
      })
      .catch(() => { if (active) setRemaining(null); });
    return () => { active = false; };
  }, [open]);
  return remaining;
}
