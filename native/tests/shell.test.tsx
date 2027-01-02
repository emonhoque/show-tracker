import { expect, test } from '@jest/globals'
import { fireEvent, renderRouter, screen } from 'expo-router/testing-library'
import { destinations } from '../src/shell/destinations'

// The router adds this to `screen`; its types do not say so.
const pathname = () => (screen as unknown as { getPathname(): string }).getPathname()

test('the shell opens on Home and every destination opens its own screen', async () => {
  await renderRouter('./src/app')
  expect(screen.getByRole('header', { name: 'Home' })).toBeTruthy()
  for (const { label, href } of destinations) {
    await fireEvent.press(screen.getAllByText(label).at(-1)!)
    expect(pathname()).toBe(href)
  }
})

test('an address without a screen says so and leads Home', async () => {
  await renderRouter('./src/app', { initialUrl: '/festival-map' })
  await fireEvent.press(screen.getByText('Go to Home'))
  expect(pathname()).toBe('/')
})
