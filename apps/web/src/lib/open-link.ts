/**
 * Opens a file's short-lived link in a new tab from a click (Client Portal Review 3 R07).
 *
 * A tab opened after the link arrives is no longer the click's, so browsers block it and View did
 * nothing. The tab is opened on the click itself, then sent to the link once it arrives. Where the
 * browser blocks new tabs, the link opens in this tab. A failure closes the empty tab and throws.
 */
export async function openLinkInNewTab(get: () => Promise<{ url: string }>): Promise<void> {
  const tab = typeof window === 'undefined' ? null : window.open('', '_blank');
  if (tab) tab.opener = null;
  try {
    const { url } = await get();
    if (tab && !tab.closed) tab.location.href = url;
    else window.location.assign(url);
  } catch (error) {
    tab?.close();
    throw error;
  }
}
