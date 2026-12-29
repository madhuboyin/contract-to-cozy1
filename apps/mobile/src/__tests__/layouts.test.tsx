// Phase 1 review: the route layouts stay mounted while the auth phase changes, so every hook must run on every
// render. With a hook after the early return React 19 does not throw for this shape, but it logs "change in the
// order of Hooks" and an internal "Expected static flag was missing" error; the test fails on any React error.
import { render, screen } from '@testing-library/react-native';
import { createContext, useContext } from 'react';

const mockPhase = createContext('signedOut');
jest.mock('../auth/AuthProvider', () => ({
  // A real context read, like the real useAuth, so React tracks the same hooks it would in the app.
  useAuth: () => ({ phase: jest.requireActual('react').useContext(mockPhase) }),
}));
jest.mock('../links/DestinationGuide', () => ({ DestinationGuide: () => null }));
jest.mock('expo-router', () => {
  const { Text } = jest.requireActual('react-native');
  return { Redirect: () => <Text>redirect</Text>, Stack: () => <Text>stack</Text> };
});

/* eslint-disable @typescript-eslint/no-require-imports */
const AppLayout = require('../../app/(app)/_layout').default;
const AuthLayout = require('../../app/(auth)/_layout').default;
/* eslint-enable @typescript-eslint/no-require-imports */

// Starts on a phase where both layouts redirect: React reports the mismatch when a render that took the early return
// is followed by one that runs the hooks, so each layout must see that transition.
const phases = ['locked', 'signedOut', 'signedIn', 'offline', 'unavailable', 'signedIn', 'signedOut', 'locked'];

for (const [name, Layout, shows] of [
  ['app', AppLayout, (phase: string) => phase === 'signedIn'],
  ['auth', AuthLayout, (phase: string) => phase === 'signedOut'],
] as const) {
  test(`the ${name} layout survives every phase change while mounted, with no React errors`, async () => {
    const errors: string[] = [];
    const spy = jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => { errors.push(args.map(String).join(' ')); });
    try {
      const view = await render(<mockPhase.Provider value={phases[0]}><Layout /></mockPhase.Provider>);
      for (const phase of phases) {
        await view.rerender(<mockPhase.Provider value={phase}><Layout /></mockPhase.Provider>);
        expect(screen.getByText(shows(phase) ? 'stack' : 'redirect')).toBeTruthy();
      }
    } finally {
      spy.mockRestore();
    }
    expect(errors).toEqual([]);
  });
}
