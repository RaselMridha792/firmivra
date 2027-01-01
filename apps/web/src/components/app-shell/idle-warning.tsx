'use client';

import { Button, Modal } from '@firmivra/ui';
import { useEffect, useState } from 'react';
import { acted, idleState, keepSession, noteCounted } from '../../lib/activity';
import { api } from '../../lib/api';

const TICK_MS = 10_000;
/** Once the time is over, how often the API is asked until it ends the session. */
const ASK_MS = 60_000;

/**
 * SEC-4: the firm workspace's warning, 2 minutes before 15 minutes without activity sign the
 * person out. Anything they do, here or in another tab, keeps them signed in and closes it.
 */
export function IdleWarning() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const stop = keepSession(() => api.currentBusiness());
    // The requests that opened the workspace counted.
    noteCounted();
    let askedAt = 0;
    const timer = setInterval(() => {
      const state = idleState();
      setOpen(state === 'ending');
      // The API answers 401 when the time is over, and lib/session.ts opens the sign-in page.
      if (state !== 'ended' || Date.now() - askedAt < ASK_MS) return;
      askedAt = Date.now();
      api.currentBusiness().catch(() => undefined);
    }, TICK_MS);
    return () => {
      clearInterval(timer);
      stop();
    };
  }, []);
  const stay = () => {
    acted();
    setOpen(false);
  };
  if (!open) return null;
  return (
    <Modal
      open
      title="You will be signed out soon"
      onClose={stay}
      footer={<Button onClick={stay}>Stay Signed In</Button>}
    >
      <p className="text-sm text-text">
        Nothing has been done here for a while, so you will be signed out in about 2 minutes.
        Anything you have not saved will be lost.
      </p>
    </Modal>
  );
}
