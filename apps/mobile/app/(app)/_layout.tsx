import { useStackAnimation } from '../../src/ui/motion';
import { Redirect, Stack } from 'expo-router';
import { useAuth } from '../../src/auth/AuthProvider';

export default function AppLayout() {
  const { phase } = useAuth();
  if (phase !== 'signedIn') return <Redirect href="/" />;
  const animation = useStackAnimation();
  return <Stack screenOptions={{ headerShown: false, animation }} />;
}
