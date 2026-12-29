import { useStackAnimation } from '../../src/ui/motion';
import { Redirect, Stack } from 'expo-router';
import { useAuth } from '../../src/auth/AuthProvider';

export default function AppLayout() {
  const { phase } = useAuth();
  // Every hook runs on every render, before any early return (the phase changes while this layout stays mounted).
  const animation = useStackAnimation();
  if (phase !== 'signedIn') return <Redirect href="/" />;
  return <Stack screenOptions={{ headerShown: false, animation }} />;
}
