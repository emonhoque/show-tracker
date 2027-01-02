import { Tabs } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { destinations } from '../shell/destinations'
import { usePalette } from '../shell/usePalette'

export default function RootLayout() {
  const palette = usePalette()
  return (
    <>
      <StatusBar style="auto" />
      <Tabs screenOptions={{
        headerStyle: { backgroundColor: palette.surface }, headerTintColor: palette.foreground,
        tabBarStyle: { backgroundColor: palette.surface, borderTopColor: palette.border },
        tabBarActiveTintColor: palette.primary, tabBarInactiveTintColor: palette.muted,
        tabBarIcon: () => null, tabBarLabelPosition: 'beside-icon',
      }}>
        {destinations.map(({ route, label }) => <Tabs.Screen key={route} name={route} options={{ title: label }} />)}
        <Tabs.Screen name="+not-found" options={{ href: null, title: 'Not found' }} />
      </Tabs>
    </>
  )
}
