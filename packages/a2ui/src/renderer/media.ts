// Which address a picture, a sound or a film may be loaded from (AS-6, AS-11).
import { checkAddress } from '../engine/address.js';

/**
 * The rule for the media of one page. Each of `origins` may have a path, which counts as in the page's own policy: one
 * that ends in "/" stands for all below it, and any other for one file. Without `origins` it is the page's own origin.
 * An address is used as it is written, or not at all. Throws for an origin that is no address.
 */
export function mediaFrom(origins?: readonly string[]): (address: unknown) => string | undefined {
  const allowed = origins?.map(origin => new URL(origin)) ?? [{ origin: location.origin, pathname: '/' }];
  return address => {
    const { baseURI } = document;
    if (!checkAddress(address, 'media') || !URL.canParse(address, baseURI)) return undefined;
    const { origin, pathname } = new URL(address, baseURI);
    return allowed.some(each => each.origin === origin && (each.pathname.endsWith('/') ? pathname.startsWith(each.pathname) : pathname === each.pathname)) ? address : undefined;
  };
}
