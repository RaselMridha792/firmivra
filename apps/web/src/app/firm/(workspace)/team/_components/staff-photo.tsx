'use client';

import {
  type StaffPhoto,
  STAFF_PHOTO_LIMITS,
  type UploadFileFacts,
  type UploadTicket,
} from '@firmivra/types';
import { Avatar, Button } from '@firmivra/ui';
import { Trash, UploadSimple } from '@phosphor-icons/react';
import { useId, useRef, useState } from 'react';
import { useApiMutation } from '../../../../../lib/query';
import { uploadFile } from '../../../../../lib/upload';
import { PHOTO_RULE, photoFailure, photoProblem } from './staff-photo-parts';

/** The three calls of one member's photo: `api.staffProfile` (their own) or `api.staff` (by id). */
export interface PhotoCalls {
  start: (facts: UploadFileFacts) => Promise<UploadTicket>;
  finish: (uploadToken: string) => Promise<StaffPhoto>;
  remove: () => Promise<StaffPhoto>;
}

/**
 * Staff Review 3 R05: the profile photo of My Profile and Edit Staff. The photo, or the initials
 * when there is none, with Upload Photo (Change Photo once there is one) and Remove Photo. JPG,
 * PNG or WebP up to 5 MB, shown without cropping. Saved at once, apart from the form's Save:
 * both screens change the same record. Without `mayChange` it only shows.
 */
export function StaffPhotoControl({
  name,
  avatarUrl,
  mayChange,
  calls,
  invalidate,
}: {
  name: string;
  avatarUrl: string | null;
  mayChange: boolean;
  calls: PhotoCalls;
  /** The queries that show the photo, read again after a change. */
  invalidate: readonly string[];
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const [problem, setProblem] = useState('');
  const [done, setDone] = useState('');
  const upload = useApiMutation(
    (file: File) =>
      uploadFile(file, {
        maxBytes: STAFF_PHOTO_LIMITS.maxBytes,
        start: calls.start,
        finish: calls.finish,
      }),
    { invalidate: [...invalidate], onSuccess: () => setDone('Photo saved.') },
  );
  const remove = useApiMutation(() => calls.remove(), {
    invalidate: [...invalidate],
    onSuccess: () => setDone('Photo removed.'),
  });
  const busy = upload.isPending || remove.isPending;
  const failed = upload.error ?? remove.error;
  const error = problem || (failed ? photoFailure(failed) : '');
  const choose = (file: File | undefined) => {
    setDone('');
    upload.reset();
    remove.reset();
    if (!file) return;
    const refused = photoProblem(file);
    setProblem(refused ?? '');
    if (!refused) upload.mutate(file);
  };
  return (
    <div data-testid="staff-photo" className="flex min-w-0 flex-wrap items-center gap-4">
      {/* The kit's Avatar at the size-20 token: the photo as it is (no crop tool), or the initials. */}
      <span
        data-testid="staff-photo-image"
        data-has-photo={avatarUrl ? 'true' : 'false'}
        className="flex shrink-0 [&>*]:size-20! [&>span]:text-2xl!"
      >
        <Avatar name={name || '?'} src={avatarUrl ?? undefined} size="xl" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <p className="text-sm font-semibold text-heading">Profile Photo</p>
        {mayChange ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
            >
              <UploadSimple aria-hidden className="size-4" />
              {upload.isPending ? 'Uploading…' : avatarUrl ? 'Change Photo' : 'Upload Photo'}
            </Button>
            {avatarUrl ? (
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setDone('');
                  setProblem('');
                  upload.reset();
                  remove.mutate(undefined);
                }}
              >
                <Trash aria-hidden className="size-4" />
                {remove.isPending ? 'Removing…' : 'Remove Photo'}
              </Button>
            ) : null}
            <input
              ref={inputRef}
              type="file"
              aria-label="Profile photo file"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
              accept={STAFF_PHOTO_LIMITS.types.join(',')}
              className="sr-only"
              onChange={(e) => {
                choose(e.target.files?.[0]);
                // The same file can be chosen again after a refusal.
                e.target.value = '';
              }}
            />
          </div>
        ) : null}
        <p className="text-xs text-muted">
          {mayChange
            ? PHOTO_RULE
            : avatarUrl
              ? 'This person or an Owner or Admin changes the photo.'
              : 'No photo yet: the initials show. This person or an Owner or Admin adds one.'}
        </p>
        {error ? (
          <p
            id={errorId}
            role="alert"
            data-testid="staff-photo-error"
            className="text-sm text-danger"
          >
            {error}
          </p>
        ) : done ? (
          <p role="status" data-testid="staff-photo-saved" className="text-sm text-success">
            {done}
          </p>
        ) : null}
      </div>
    </div>
  );
}
