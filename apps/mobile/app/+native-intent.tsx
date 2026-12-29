import { WEB_URL } from '../src/config';
import { parseAskLink } from '../src/links/destination';
import { pendingDestination } from '../src/links/pendingDestination';

/** Ask links wait for sign-in and unlock instead of becoming a route. Every other address is left to the router. */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string | null {
  try {
    const destination = parseAskLink(path, WEB_URL);
    if (!destination) return path;
    pendingDestination.link(destination);
    // Already open: stay on the current screen (DestinationGuide brings Ask forward).
    return initial ? '/' : null;
  } catch {
    return '/';
  }
}
