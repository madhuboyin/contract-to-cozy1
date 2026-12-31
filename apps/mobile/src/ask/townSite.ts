import { Linking } from 'react-native';

/** The federal directory of local government websites. Cozy keeps no list of town sites, so it never guesses one town's address. */
export const TOWN_SITES = 'https://www.usa.gov/local-governments';
export const openTownSites = () => { void Linking.openURL(TOWN_SITES).catch(() => undefined); };
/** The answer had nothing to read for the town, so the town's own site is where to look. */
export const noTownFeed = (title: string) => /\bno (?:alerts|trash and recycling) feed for\b|^No upcoming events found\b/i.test(title);
