'use client';

import {
  ArrowRight,
  CalendarBlank,
  ChatCircleDots,
  CreditCard,
  EnvelopeSimple,
  Headset,
  MapPin,
  Phone,
  PhoneCall,
  Storefront,
  X,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { Fragment, useRef, useState } from 'react';
import { COMPANY } from '../../../../lib/company';
import {
  CHAT_TOPICS,
  type ChatTopicId,
  DEPARTMENTS,
  type DepartmentId,
  telHref,
} from '../../../../lib/site-contact';
import { ScheduleDemoButton } from '../../_components/schedule-demo';
import {
  CONTACT_CALL_DIALOG_ID,
  CONTACT_CALLBACK_DIALOG_ID,
  CONTACT_EMAIL_DIALOG_ID,
  ContactCallbackDialog,
  ContactCallDialog,
  ContactEmailDialog,
} from './contact-dialogs';

type Open = { kind: 'email' } | { kind: 'callback' } | { kind: 'call'; department: DepartmentId };

const DEPARTMENT_ICONS = { support: Headset, billing: CreditCard, sales: Storefront } as const;

const address = [
  COMPANY.address.line1,
  COMPANY.address.line2,
  COMPANY.address.city,
  `${COMPANY.address.state} ${COMPANY.address.postalCode}`,
].join(', ');

/**
 * FIR-70 H12: Contact Us's ways to connect. The phone card and each department open the phone
 * details; Email us opens the contact form; Click to Chat opens the automated guide (fixed
 * answers, no person and no AI); Request a Demo opens the Schedule Demo dialog (H07). Both forms
 * are kept as website inquiries for Super Admin.
 */
export function ContactChannels() {
  const [open, setOpen] = useState<Open | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const close = () => setOpen(null);

  return (
    <>
      <div className="mt-10 grid gap-6 lg:grid-cols-[minmax(0,26rem)_1fr]">
        <article className="flex flex-col gap-5 rounded-2xl bg-linear-to-br from-site-ink via-site-deep to-site-teal p-6 text-white">
          <div>
            <p className="text-xs font-bold tracking-eyebrow text-site-mint">CUSTOMER SERVICE</p>
            <h3 className="mt-2 text-2xl font-bold">Let’s talk about your firm.</h3>
            <p className="mt-2 text-sm text-white/85">
              Select the phone to view customer service information.
            </p>
          </div>
          <button
            type="button"
            aria-haspopup="dialog"
            aria-controls={CONTACT_CALL_DIALOG_ID}
            aria-label={`View phone details for Customer Service — Firmivra phone ${COMPANY.phone}`}
            onClick={() => setOpen({ kind: 'call', department: 'customer-service' })}
            className="mx-auto flex w-full max-w-60 flex-col items-center gap-3 rounded-3xl border-4 border-white/25 bg-site-ink px-5 py-8 text-center shadow-lg hover:border-site-mint focus-visible:outline-white"
          >
            <span aria-hidden className="h-1.5 w-12 rounded-pill bg-white/30" />
            <span className="text-xs font-bold tracking-eyebrow text-site-mint">FIRMIVRA</span>
            <PhoneCall size={40} weight="duotone" aria-hidden />
            <span className="text-2xl font-extrabold">{COMPANY.phone}</span>
            <span className="text-xs font-bold tracking-eyebrow text-white/70">
              FIRMIVRA CONTACT NUMBER
            </span>
            <span className="inline-flex items-center gap-1 text-sm font-bold text-site-mint">
              Phone details <ArrowRight size={14} weight="bold" aria-hidden />
            </span>
          </button>
          <p className="text-center text-sm text-white/80">Firmivra customer service</p>
        </article>

        <div className="grid gap-4">
          <ChannelCard
            icon={<EnvelopeSimple size={28} weight="duotone" aria-hidden />}
            text="Open the contact form to write an inquiry."
          >
            <button
              type="button"
              aria-haspopup="dialog"
              aria-controls={CONTACT_EMAIL_DIALOG_ID}
              onClick={() => setOpen({ kind: 'email' })}
              className={channelButton}
            >
              Email us <ArrowRight size={16} weight="bold" aria-hidden />
            </button>
          </ChannelCard>
          <ChannelCard
            icon={<ChatCircleDots size={28} weight="duotone" aria-hidden />}
            text="Explore common questions with the automated guide."
          >
            <button
              type="button"
              aria-expanded={chatOpen}
              aria-controls="contact-chat-panel"
              onClick={() => setChatOpen((v) => !v)}
              className={channelButton}
            >
              Click to Chat <ArrowRight size={16} weight="bold" aria-hidden />
            </button>
          </ChannelCard>
          <ChannelCard
            icon={<CalendarBlank size={28} weight="duotone" aria-hidden />}
            text="Share your preferred time of day; the team will email available demo times."
          >
            <ScheduleDemoButton className={channelButton}>
              Request a Demo <ArrowRight size={16} weight="bold" aria-hidden />
            </ScheduleDemoButton>
          </ChannelCard>
        </div>
      </div>

      {chatOpen ? (
        <ChatGuide
          onClose={() => setChatOpen(false)}
          onCallback={() => setOpen({ kind: 'callback' })}
        />
      ) : null}

      <div aria-labelledby="contact-departments-title" role="region" className="mt-14">
        <p className="text-xs font-bold tracking-eyebrow text-platform-teal">
          FIND THE RIGHT CONVERSATION
        </p>
        <h3 id="contact-departments-title" className="mt-2 text-2xl font-bold text-heading">
          More ways to connect.
        </h3>
        <p className="mt-1 text-muted">Find the right department for your question.</p>
        <ul className="mt-6 grid gap-4 md:grid-cols-3">
          {DEPARTMENTS.filter((d) => d.id !== 'customer-service').map((d) => {
            const Icon = DEPARTMENT_ICONS[d.id as keyof typeof DEPARTMENT_ICONS];
            return (
              <li
                key={d.id}
                className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-5"
              >
                <span
                  aria-hidden
                  className="flex size-11 items-center justify-center rounded-full bg-brand-50 text-action"
                >
                  <Icon size={22} weight="duotone" />
                </span>
                <div>
                  <h4 className="font-bold text-heading">{d.name}</h4>
                  <p className="text-sm text-muted">{d.note}</p>
                </div>
                <button
                  type="button"
                  aria-haspopup="dialog"
                  aria-controls={CONTACT_CALL_DIALOG_ID}
                  aria-label={`View phone details for ${d.name} — Firmivra phone ${COMPANY.phone}`}
                  onClick={() => setOpen({ kind: 'call', department: d.id })}
                  className="flex min-h-11 items-center justify-between gap-3 rounded-xl border border-border px-4 text-left hover:border-action hover:bg-brand-50"
                >
                  <span className="font-bold text-heading">{COMPANY.phone}</span>
                  <span className="inline-flex items-center gap-1 text-sm font-bold text-action">
                    Phone details <ArrowRight size={14} weight="bold" aria-hidden />
                  </span>
                </button>
                <span className="text-xs font-bold tracking-eyebrow text-muted">
                  SHARED FIRMIVRA NUMBER
                </span>
              </li>
            );
          })}
        </ul>
        <p className="mt-6 flex items-center gap-2 text-heading">
          <MapPin size={20} weight="duotone" className="shrink-0 text-action" aria-hidden />
          {address}
        </p>
      </div>

      {open?.kind === 'email' ? <ContactEmailDialog onClose={close} /> : null}
      {open?.kind === 'callback' ? <ContactCallbackDialog onClose={close} /> : null}
      {open?.kind === 'call' ? (
        <ContactCallDialog department={open.department} onClose={close} />
      ) : null}
    </>
  );
}

const channelButton =
  'inline-flex min-h-11 items-center gap-2 rounded-xl text-lg font-bold text-heading hover:text-action';

function ChannelCard({
  icon,
  text,
  children,
}: {
  icon: React.ReactNode;
  text: string;
  children: React.ReactNode;
}) {
  return (
    <article className="flex items-center gap-4 rounded-2xl border border-border bg-surface p-5">
      <span className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-brand-50 text-action">
        {icon}
      </span>
      <div>
        {children}
        <p className="text-sm text-muted">{text}</p>
      </div>
    </article>
  );
}

/** The automated guide: the design's three topics, each with its fixed answer. */
function ChatGuide({ onClose, onCallback }: { onClose: () => void; onCallback: () => void }) {
  const [topic, setTopic] = useState<ChatTopicId | null>(null);
  const [handoff, setHandoff] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const chosen = CHAT_TOPICS.find((t) => t.id === topic);

  return (
    <section
      id="contact-chat-panel"
      aria-labelledby="contact-chat-panel-title"
      className="mt-8 rounded-2xl border border-border bg-subtle p-6"
      ref={(el) => {
        // Opening it moves focus to its heading, as the design does.
        if (el && document.activeElement?.getAttribute('aria-controls') === 'contact-chat-panel') {
          titleRef.current?.focus({ preventScroll: true });
        }
      }}
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-xs font-bold tracking-eyebrow text-site-teal">AUTOMATED GUIDE</p>
          <h3
            id="contact-chat-panel-title"
            ref={titleRef}
            tabIndex={-1}
            className="mt-2 text-2xl font-bold text-heading focus:outline-none"
          >
            Let’s explore your next question.
          </h3>
          <p className="mt-1 text-muted">
            Choose a topic below for a quick answer from our automated guide.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close automated guide"
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-heading hover:bg-surface"
        >
          <X size={22} weight="bold" aria-hidden />
        </button>
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_minmax(0,20rem)]">
        <div>
          <div
            role="log"
            aria-live="polite"
            aria-label="Automated guide conversation"
            className="flex flex-col gap-3 rounded-xl bg-surface p-4"
          >
            <Bubble speaker="FIRMIVRA · AUTOMATED GUIDE">
              Choose a topic for an answer, or open the callback request form.
            </Bubble>
            {chosen ? (
              <Fragment key={chosen.id}>
                <Bubble speaker="YOU" visitor>
                  {chosen.question}
                </Bubble>
                <Bubble speaker="FIRMIVRA · AUTOMATED GUIDE">
                  <GuideAnswer text={chosen.answer} />
                </Bubble>
              </Fragment>
            ) : null}
          </div>
          <p className="mt-4 text-sm font-bold text-heading">Choose a topic</p>
          <div role="group" aria-label="Conversation topics" className="mt-2 flex flex-wrap gap-2">
            {CHAT_TOPICS.map((t) => (
              <button
                key={t.id}
                type="button"
                aria-pressed={topic === t.id}
                onClick={() => setTopic(t.id)}
                className={`min-h-11 rounded-pill border px-4 text-sm font-bold ${topic === t.id ? 'border-action bg-action text-on-action' : 'border-border bg-surface text-heading hover:border-action'}`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
        <aside className="flex flex-col gap-3 rounded-xl bg-surface p-5">
          <Phone size={28} weight="duotone" className="text-action" aria-hidden />
          <h4 className="font-bold text-heading">A more personal next step.</h4>
          <p className="text-sm text-muted">Explore the callback and live-person options.</p>
          <button
            type="button"
            aria-haspopup="dialog"
            aria-controls={CONTACT_CALLBACK_DIALOG_ID}
            onClick={onCallback}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-control bg-action px-4 font-semibold text-on-action hover:bg-action-hover"
          >
            Request a Call <ArrowRight size={16} weight="bold" aria-hidden />
          </button>
          <button
            type="button"
            aria-expanded={handoff}
            aria-controls="contact-handoff-status"
            onClick={() => setHandoff(true)}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-control border border-border px-4 font-semibold text-heading hover:border-action"
          >
            View live-person option <ArrowRight size={16} weight="bold" aria-hidden />
          </button>
          <p id="contact-handoff-status" role="status" className="text-sm text-heading">
            {handoff ? (
              <>
                To speak with a person, call Firmivra customer service at{' '}
                <a href={telHref(COMPANY.phone)} className="font-bold text-action underline">
                  {COMPANY.phone}
                </a>
                , or request a call.
              </>
            ) : null}
          </p>
        </aside>
      </div>
    </section>
  );
}

/** A guide answer; {pricing} is a link to Packages & Pricing. */
function GuideAnswer({ text }: { text: string }) {
  const [before, after] = text.split('{pricing}');
  if (after === undefined) return text;
  return (
    <>
      {before}
      <Link href="/pricing" className="font-bold text-action underline">
        Packages &amp; Pricing
      </Link>
      {after}
    </>
  );
}

function Bubble({
  speaker,
  visitor = false,
  children,
}: {
  speaker: string;
  visitor?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`max-w-[85%] rounded-2xl px-4 py-3 ${visitor ? 'self-end bg-action text-on-action' : 'self-start bg-subtle text-heading'}`}
    >
      <span
        className={`block text-xs font-bold tracking-eyebrow ${visitor ? 'text-on-action' : 'text-muted'}`}
      >
        {speaker}
      </span>
      <p className="mt-1 text-sm">{children}</p>
    </div>
  );
}
