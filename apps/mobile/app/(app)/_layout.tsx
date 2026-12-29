import { useStackAnimation } from '../../src/ui/motion';
import { useTheme } from '../../src/ui/theme';
import { Redirect, Stack } from 'expo-router';
import { useAuth } from '../../src/auth/AuthProvider';
import { DestinationGuide } from '../../src/links/DestinationGuide';

export default function AppLayout() {
  const { phase } = useAuth();
  // Every hook runs on every render, before any early return (the phase changes while this layout stays mounted).
  const animation = useStackAnimation();
  const { background } = useTheme();
  if (phase !== 'signedIn') return <Redirect href="/" />;
  return <><DestinationGuide /><Stack screenOptions={{ headerShown: false, animation, contentStyle: { backgroundColor: background } }} /></>;
}
