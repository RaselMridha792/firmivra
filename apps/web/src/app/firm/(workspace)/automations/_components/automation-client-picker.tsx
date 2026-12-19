'use client';

import { useEffect, useRef, useState } from 'react';
import { api } from '../../../../../lib/api';
import { useApiQuery } from '../../../../../lib/query';

/** Searchable client selection shared by Automations' R03 confirmation and R28 explanation. */
export function AutomationClientPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (id: string) => void;
}) {
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [selected, setSelected] = useState<{ id: string; name: string } | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const clients = useApiQuery(['clients', 'automation-picker', term], () =>
    api.clients.list({ search: term || undefined, limit: 20 }),
  );

  useEffect(() => {
    const timer = setTimeout(() => setTerm(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => () => clearTimeout(closeTimerRef.current), []);

  const choose = (client: { id: string; displayName: string }) => {
    setSelected({ id: client.id, name: client.displayName });
    setSearch('');
    setTerm('');
    setOpen(false);
    onChange(client.id);
  };
  const currentResults = search.trim() === term && !clients.isPending;
  const options = currentResults ? (clients.data?.items ?? []) : [];
  return (
    <div className="relative">
      <label
        htmlFor="automation-client-picker"
        className="mb-1 block text-sm font-medium text-heading"
      >
        Client *
      </label>
      <input
        id="automation-client-picker"
        role="combobox"
        aria-label="Client *"
        aria-required="true"
        aria-expanded={open}
        aria-controls="automation-client-picker-list"
        aria-activedescendant={
          open && options[active] ? `automation-client-option-${active}` : undefined
        }
        aria-autocomplete="list"
        autoComplete="off"
        placeholder="Search clients by name"
        className="w-full rounded-control border border-border bg-surface px-3 py-2 text-sm text-text outline-none focus:border-action"
        value={open ? search : selected?.id === value ? selected.name : ''}
        onFocus={() => {
          clearTimeout(closeTimerRef.current);
          setActive(0);
          setOpen(true);
        }}
        onBlur={() => {
          closeTimerRef.current = setTimeout(() => setOpen(false), 150);
        }}
        onChange={(event) => {
          setSearch(event.target.value);
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setOpen(false);
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setActive((index) => Math.min(index + 1, Math.max(options.length - 1, 0)));
          }
          if (event.key === 'ArrowUp') {
            event.preventDefault();
            setActive((index) => Math.max(index - 1, 0));
          }
          if (event.key === 'Enter' && open && currentResults && options[active]) {
            event.preventDefault();
            choose(options[active]);
          }
        }}
      />
      {value ? (
        <button
          type="button"
          className="mt-1 text-xs font-medium text-link hover:underline"
          onClick={() => {
            setSearch('');
            setSelected(null);
            onChange('');
          }}
        >
          Clear client
        </button>
      ) : null}
      {open ? (
        <ul
          id="automation-client-picker-list"
          role="listbox"
          aria-label="Clients"
          className="absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-control border border-border bg-surface py-1 shadow-md"
        >
          {!currentResults ? (
            <li className="px-3 py-2 text-sm text-muted">Searching…</li>
          ) : clients.error ? (
            <li role="alert" className="px-3 py-2 text-sm text-danger">
              Clients are not available
            </li>
          ) : options.length === 0 ? (
            <li className="px-3 py-2 text-sm text-muted">No clients match</li>
          ) : (
            options.map((client, index) => (
              <li
                key={client.id}
                id={`automation-client-option-${index}`}
                role="option"
                aria-selected={client.id === value}
                className={`cursor-pointer px-3 py-2 text-sm text-text ${index === active ? 'bg-subtle' : ''}`}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActive(index)}
                onClick={() => choose(client)}
              >
                {client.displayName}
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}
