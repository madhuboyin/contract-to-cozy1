import { Redirect } from 'expo-router';
import { ActivityIndicator, View } from 'react-native';
import { useAuth } from '../src/auth/AuthProvider';
import { useTheme } from '../src/ui/theme';

/** Routes by session state. Every screen group re-checks this, so a sign-out anywhere lands on login. */
export default function Index() {
  const { phase } = useAuth();
  const theme = useTheme();
  if (phase === 'signedIn') return <Redirect href="/ask" />;
  if (phase === 'signedOut') return <Redirect href="/login" />;
  if (phase === 'locked' || phase === 'offline' || phase === 'unavailable') return <Redirect href="/unlock" />;
  return (
    <View accessibilityLabel="Loading" style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.background }}>
      <ActivityIndicator color={theme.brand} />
    </View>
  );
}
