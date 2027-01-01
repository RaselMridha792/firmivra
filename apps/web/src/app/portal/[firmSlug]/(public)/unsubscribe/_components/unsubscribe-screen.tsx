'use client';

import { ApiRequestError } from '@firmivra/types';
import { Button, Card, PageContainer, Skeleton } from '@firmivra/ui';
import { useEffect, useState } from 'react';
import { api } from '../../../../../../lib/api';
import { errorCode, errorMessage } from '../../../../../../lib/errors';
import { usePortal } from '../../../layout';
import { ButtonLink } from '../../_components/button-link';
import { FirmContactLinks } from '../../_components/firm-contact';
import { linkFits, unsubscribeToken } from './unsubscribe-link';

type State =
  | { kind: 'loading' }
  | { kind: 'open'; token: string }
  | { kind: 'saving'; token: string }
  | { kind: 'done' }
  | { kind: 'ended' }
  | { kind: 'error'; token: string | null; message: string };

/**
 * /{firm}/unsubscribe#token=… (Templates R3-R05): the no-login link in an announcement or a
 * campaign email. Opening it only checks the link; the button is the one action that stops those
 * emails. The page never names the client, and essential account emails are not affected.
 */
export function UnsubscribeScreen() {
  const { business } = usePortal();
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [campaign, setCampaign] = useState(false);

  useEffect(() => {
    const token = unsubscribeToken(window.location.hash);
    let live = true;
    // A link without a token opens nothing: the same answer as an ended one.
    (token
      ? api.announcementUnsubscribe.info(token)
      : Promise.reject(new ApiRequestError(404, 'NOT_FOUND', 'No unsubscribe token'))
    )
      .then((info) => {
        if (!live) return;
        setCampaign(info.kind === 'CAMPAIGN');
        setState(
          token && linkFits(info, business.slug) ? { kind: 'open', token } : { kind: 'ended' },
        );
      })
      .catch((error: unknown) => {
        if (!live) return;
        if (errorCode(error) === 'NOT_FOUND') setState({ kind: 'ended' });
        else setState({ kind: 'error', token: null, message: errorMessage(error) });
      });
    return () => {
      live = false;
    };
  }, [business.slug]);

  const confirm = (token: string) => {
    setState({ kind: 'saving', token });
    api.announcementUnsubscribe
      .confirm(token)
      .then(() => setState({ kind: 'done' }))
      .catch((error: unknown) => {
        if (errorCode(error) === 'NOT_FOUND') setState({ kind: 'ended' });
        else setState({ kind: 'error', token, message: errorMessage(error) });
      });
  };

  // The link to confirm: the open one, or the one whose confirm just failed (try again).
  const linkToken =
    state.kind === 'open' || state.kind === 'saving' || state.kind === 'error' ? state.token : null;

  return (
    <PageContainer className="py-10">
      <Card className="mx-auto grid max-w-xl gap-4" data-testid="announcement-unsubscribe">
        {state.kind === 'loading' ? (
          <>
            <h1 className="text-2xl font-bold text-heading">Unsubscribe</h1>
            <p className="text-text">Checking your link…</p>
            <Skeleton className="h-11 w-full" />
          </>
        ) : linkToken ? (
          <>
            <h1 className="text-2xl font-bold text-heading">
              {campaign ? 'Stop These Emails?' : 'Stop Announcement Emails?'}
            </h1>
            <p className="text-text">
              {campaign
                ? `${business.name} sends emails such as news, offers and reminders. Confirm below to stop getting them.`
                : `${business.name} sends announcements such as office news and service updates. Confirm below to stop getting them by email.`}
            </p>
            <p className="text-text" data-testid="essential-notices">
              You will still get emails about your own account, such as documents to sign, invoices
              and messages from the firm.
            </p>
            {state.kind === 'error' ? (
              <p role="alert" className="text-danger">
                {state.message}
              </p>
            ) : null}
            <Button disabled={state.kind === 'saving'} onClick={() => confirm(linkToken)}>
              {state.kind === 'saving' ? 'Unsubscribing…' : 'Unsubscribe'}
            </Button>
          </>
        ) : state.kind === 'done' ? (
          <>
            <h1 className="text-2xl font-bold text-heading">You Are Unsubscribed</h1>
            <p role="status" className="text-text">
              {business.name} will no longer send you {campaign ? 'these' : 'announcement'} emails.
              Emails about your own account still arrive.
            </p>
            <ButtonLink variant="outline" href={`/${business.slug}`}>
              Go to {business.name}
            </ButtonLink>
          </>
        ) : (
          <>
            <h1 className="text-2xl font-bold text-heading">This Link Has Ended</h1>
            <p className="text-text">
              {state.kind === 'error'
                ? state.message
                : 'It has expired or was already used. Contact the firm to change which emails you get.'}
            </p>
            <div className="rounded-card border border-border bg-surface p-4">
              <p className="mb-2 font-semibold text-heading">Contact {business.name}</p>
              <FirmContactLinks />
            </div>
          </>
        )}
      </Card>
    </PageContainer>
  );
}
