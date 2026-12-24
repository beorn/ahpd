/**
 * The one rule for a link a program prints that the host may hand a person.
 *
 * A sign-in and a verification each print a page to open, and each row names
 * the hosts that page may be at. The host offers only the first `https:`
 * address at one of those hosts, whole, with no user name, password or port,
 * and never one that holds a secret: any other address a program prints, or a
 * program that was told to print, is never offered.
 */

/**
 * The first link in `text` at one of `hosts`, or nothing.
 *
 * A host matches only whole, case folded: `accounts.google.com.evil.example`
 * and `evil-accounts.google.com` are other hosts. Trailing punctuation a
 * sentence puts after an address is not part of it.
 */
export const linkAt = (text: string, hosts: readonly string[], secrets: readonly string[] = []): string | undefined => {
  const allowed = new Set(hosts.map((one) => one.toLowerCase()));
  for (const found of text.matchAll(/https:\/\/[^\s"'<>`]+/g)) {
    const written = found[0].replace(/[.,;:]+$/, '');
    let url: URL;
    try { url = new URL(written); }
    catch { continue; }
    if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '') continue;
    if (!allowed.has(url.hostname.toLowerCase())) continue;
    if (secrets.some((one) => one !== '' && url.href.includes(one))) continue;
    return url.href;
  }
  return undefined;
};
