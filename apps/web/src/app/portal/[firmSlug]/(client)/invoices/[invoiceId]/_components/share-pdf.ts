'use client';

import { useRef, useState, useSyncExternalStore } from 'react';

const PDF = 'application/pdf';

/** Whether this browser can hand a PDF to another app (most phones; some desktop browsers). */
export function canSharePdf(nav: Pick<Navigator, 'share' | 'canShare'>): boolean {
  try {
    return (
      typeof nav.share === 'function' &&
      typeof nav.canShare === 'function' &&
      nav.canShare({ files: [new File(['%PDF-'], 'invoice.pdf', { type: PDF })] })
    );
  } catch {
    return false;
  }
}

const never = () => () => undefined;

export type ShareState = 'idle' | 'preparing' | 'ready' | 'failed';

/**
 * Client Portal Review 3 R10: Share PDF gives the invoice's PDF itself to the app the client picks
 * (never the short-lived link). A browser shares only right after a click, so when fetching the
 * file took too long the file is kept and the next click shares it (`ready`).
 */
export function useSharePdf(fileName: string, link: () => Promise<{ url: string }>) {
  const supported = useSyncExternalStore(
    never,
    () => canSharePdf(navigator),
    () => false,
  );
  const [state, setState] = useState<ShareState>('idle');
  const fileRef = useRef<File | null>(null);
  const share = async () => {
    setState('preparing');
    try {
      if (!fileRef.current) {
        const answer = await fetch((await link()).url);
        if (!answer.ok) throw new Error('NoPdf');
        fileRef.current = new File([await answer.blob()], fileName, { type: PDF });
      }
      await navigator.share({ files: [fileRef.current], title: fileName });
      fileRef.current = null;
      setState('idle');
    } catch (error) {
      const name = error instanceof DOMException ? error.name : '';
      // The client closed the share sheet: nothing went wrong.
      if (name === 'AbortError') setState('idle');
      else if (name === 'NotAllowedError' && fileRef.current) setState('ready');
      else {
        fileRef.current = null;
        setState('failed');
      }
    }
  };
  return { supported, state, share };
}
