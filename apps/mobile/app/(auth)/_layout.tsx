import { Redirect, Stack } from 'expo-router';
import { useAuth } from '../../src/auth/AuthProvider';

export default function AuthLayout() {
  const { phase } = useAuth();
  if (phase === 'signedIn' || phase === 'locked' || phase === 'offline') return <Redirect href="/" />;
  return <Stack screenOptions={{ headerShown: false }} />;
}
