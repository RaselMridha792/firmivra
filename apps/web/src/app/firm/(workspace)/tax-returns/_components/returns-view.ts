// Review 2 (TX-F03): the Tax Returns list's tab, filters, search and page live in the address,
// so a row's action (Request Client Information, Send Message, ...) comes Back to the list as it
// was. A plain module: the server page reads the address with it and the screen writes it.
export const RETURNS_VIEW = {
  tab: 'all',
  year: '',
  formType: '',
  clientType: '',
  assigned: '',
  /** A workflow status or IN_PROGRESS (the page validates it as `initialStatus`). */
  status: '',
  q: '',
  archived: '',
  page: '1',
  /** Review 3 F03: the queue pill, sort, page size and Last Updated range come Back too. */
  queue: 'all',
  sort: 'updated',
  desc: '1',
  size: '10',
  updatedFrom: '',
  updatedTo: '',
};
