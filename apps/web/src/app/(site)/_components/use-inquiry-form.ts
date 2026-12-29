'use client';

import type { PublicInquiry } from '@firmivra/types';
import { type FormEvent, useState } from 'react';
import { api } from '../../../lib/api';
import {
  checkInquiry,
  firstInvalid,
  type InquiryErrors,
  sendFailure,
} from '../../../lib/website-inquiry';

export type InquiryStep = 'details' | 'review' | 'sent';

/**
 * A website form's state (FIR-70 H08, H11, H12, H13): the fields as typed, their messages, the
 * step (details, review, sent) and sending through POST /public/inquiries. Review checks with
 * the API's own rules and moves focus to the first field that failed (`${idPrefix}-${field}`).
 * With `skipReview`, the form sends straight from the details step.
 */
export function useInquiryForm<F extends object>({
  empty,
  build,
  idPrefix,
  order,
  what,
  skipReview = false,
}: {
  empty: F;
  build: (form: F) => PublicInquiry;
  idPrefix: string;
  order: readonly string[];
  /** "inquiry", "question"…: the send error names it. */
  what: string;
  skipReview?: boolean;
}) {
  const [form, setForm] = useState<F>(empty);
  const [errors, setErrors] = useState<InquiryErrors>({});
  const [step, setStep] = useState<InquiryStep>('details');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  const set = <K extends keyof F>(key: K, value: F[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };

  /** The body to send, or null after showing the messages and focusing the first failed field. */
  const checked = (): PublicInquiry | null => {
    const result = checkInquiry(build(form));
    if (result.ok) return result.body;
    setErrors(result.errors);
    setStep('details');
    const first = firstInvalid(order, result.errors);
    if (first)
      requestAnimationFrame(() => document.getElementById(`${idPrefix}-${first}`)?.focus());
    return null;
  };

  const send = async () => {
    const body = checked();
    if (!body) return;
    setSending(true);
    setSendError(null);
    try {
      await api.publicInquiries.create(body);
      setStep('sent');
    } catch (error) {
      setSendError(sendFailure(error, what));
    } finally {
      setSending(false);
    }
  };

  /** The details form's submit: review, or send at once with `skipReview`. */
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (skipReview) {
      void send();
      return;
    }
    if (!checked()) return;
    setSendError(null);
    setStep('review');
  };

  const clear = () => {
    setForm(empty);
    setErrors({});
    setSendError(null);
    document.getElementById(`${idPrefix}-${order[0]}`)?.focus();
  };

  /** Back to an empty form, for "Ask another question". */
  const restart = () => {
    setForm(empty);
    setErrors({});
    setSendError(null);
    setStep('details');
  };

  return { form, errors, step, setStep, sending, sendError, set, submit, send, clear, restart };
}
