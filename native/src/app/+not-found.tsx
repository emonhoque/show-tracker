import { Link } from 'expo-router'
import { StyleSheet, View } from 'react-native'
import { Placeholder } from '../shell/Placeholder'
import { usePalette } from '../shell/usePalette'

export default function NotFound() {
  const palette = usePalette()
  return (
    <View style={styles.page}>
      <Placeholder title="Nothing here" />
      <Link href="/" style={[styles.link, { color: palette.primary, backgroundColor: palette.background }]}>Go to Home</Link>
    </View>
  )
}

const styles = StyleSheet.create({ page: { flex: 1 }, link: { padding: 16, fontSize: 16 } })
