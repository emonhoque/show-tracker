import { ScrollView, StyleSheet, Text } from 'react-native'
import { usePalette } from './usePalette'

/** Stands where a screen will be. It says so plainly, so that nobody takes the shell for a converted screen. */
export function Placeholder({ title }: { title: string }) {
  const palette = usePalette()
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: palette.background }} contentContainerStyle={styles.content}>
      <Text accessibilityRole="header" style={[styles.title, { color: palette.foreground }]}>{title}</Text>
      <Text style={[styles.text, { color: palette.muted }]}>This screen has not been converted yet.</Text>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 8 },
  title: { fontSize: 24, fontWeight: '800' },
  text: { fontSize: 16, lineHeight: 24 },
})
