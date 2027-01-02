import { useState } from 'react';
import { ActivityIndicator, Image, Modal, Platform, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import { Btn } from '../ask/Interactions';
import { RoundButton } from '../ui/controls';
import { useReducedMotion } from '../ui/motion';
import { HEADING, useTheme } from '../ui/theme';
import type { Preview } from './documents';

/**
 * A document, read without leaving the app. The file is a private copy that goes away when this closes. Nothing in it can run or lead anywhere:
 * the viewer has no scripts and opens only that file.
 */
export function FilePreview({ file, onClose, onOutside }: { file: Preview; onClose(): void; /** Open it in another app instead. */ onOutside(): void }) {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const ios = Platform.OS === 'ios';
  return (
    <Modal visible animationType={reduced ? 'none' : 'slide'} presentationStyle="pageSheet" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <SafeAreaView edges={['top', 'left', 'right', 'bottom']} style={[styles.fill, { backgroundColor: theme.background }]} onAccessibilityEscape={onClose}>
        <View style={[styles.header, { borderColor: theme.border }]}>
          <RoundButton icon="close" label="Done" onPress={onClose} />
          <Text accessibilityRole="header" numberOfLines={2} maxFontSizeMultiplier={1.6} style={[styles.title, { color: theme.text }]}>{file.title}</Text>
          <View style={styles.side} />
        </View>
        {failed ? (
          <View style={styles.note}>
            <Text accessibilityRole="alert" style={[styles.body, { color: theme.text }]}>This file can’t be shown here.</Text>
            <Btn theme={theme} wide label="Open in another app" onPress={onOutside} />
          </View>
        ) : (
          <View style={styles.fill}>
            {file.kind === 'image' ? (
              <ScrollView style={styles.fill} contentContainerStyle={styles.photo} maximumZoomScale={5} minimumZoomScale={1} centerContent>
                <Image accessible accessibilityLabel={file.title} source={{ uri: file.uri }} resizeMode="contain" onLoadEnd={() => setLoading(false)} onError={() => { setLoading(false); setFailed(true); }} style={styles.image} />
              </ScrollView>
            ) : (
              <WebView testID="file-preview" style={styles.fill} source={{ uri: file.uri }} originWhitelist={['file://*']} allowingReadAccessToURL={file.uri}
                javaScriptEnabled={false} onShouldStartLoadWithRequest={request => request.url.startsWith('file://')} onLoadEnd={() => setLoading(false)} onError={() => { setLoading(false); setFailed(true); }} />
            )}
            {loading ? <View pointerEvents="none" style={styles.loading}><ActivityIndicator size="large" color={theme.brand} /></View> : null}
          </View>
        )}
        <View style={[styles.footer, { borderColor: theme.border }]}>
          <Btn theme={theme} wide label={ios ? 'Share or save' : 'Open in another app'}
            onPress={() => { if (ios) void Share.share({ url: file.uri }).catch(() => undefined); else onOutside(); }} />
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  title: { ...HEADING, flex: 1, textAlign: 'center', fontSize: 17, lineHeight: 23 },
  side: { width: 44 },
  photo: { flexGrow: 1 },
  image: { flex: 1, minHeight: 320 },
  note: { flex: 1, justifyContent: 'center', padding: 24, gap: 16 },
  loading: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  body: { fontSize: 16, lineHeight: 23, textAlign: 'center' },
  footer: { paddingHorizontal: 20, paddingTop: 10, paddingBottom: 6, borderTopWidth: StyleSheet.hairlineWidth },
});
