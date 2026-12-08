// Recap artwork palettes (MAINT-14, DEC-258, DEC-259): one dedicated palette per application theme, shared by
// annual and All time and independent of light and dark appearance. Exhaustive over `ThemeId` so a new theme must
// define its Recap colours at compile time.
import type { ThemeId } from '@/lib/theme-registry'
import type { Palette } from '../palette'

export interface NumbersColors { id: string; paper: string; ink: string; accent: string; muted: string; onBand: string }
export interface LineupColors { id: string; ground: string; hi: string; lo: string; alt: string; on: string }
export interface RecapColors { wall: Palette; numbers: NumbersColors; lineup: LineupColors }

export const RECAP_COLORS: Record<ThemeId, RecapColors> = {
  monochrome: {
    wall: { ground: '#0f0f0f', accent: '#f2f0ea', onAccent: '#0f0f0f' },
    numbers: { id: 'newsprint', paper: '#f2f0ea', ink: '#383838', accent: '#050505', muted: '#55534f', onBand: '#cfccc4' },
    lineup: { id: 'silver', ground: '#101010', hi: '#cfccc4', lo: '#ffffff', alt: '#989690', on: '#101010' },
  },
  blacklight: {
    wall: { ground: '#000000', accent: '#22d3ee', onAccent: '#001a20' },
    numbers: { id: 'uv-black', paper: '#06070a', ink: '#eafcff', accent: '#22d3ee', muted: '#9fb0b8', onBand: '#0a566c' },
    lineup: { id: 'ultraviolet', ground: '#16052e', hi: '#22d3ee', lo: '#ffffff', alt: '#f0abfc', on: '#04161c' },
  },
  lemonade: {
    wall: { ground: '#14260a', accent: '#e4f15c', onAccent: '#14260a' },
    numbers: { id: 'lemon-cream', paper: '#fbf7d6', ink: '#1a240f', accent: '#346503', muted: '#53583c', onBand: '#c4ee55' },
    lineup: { id: 'zest', ground: '#f4e867', hi: '#274d02', lo: '#14200a', alt: '#6a4300', on: '#fbf7d6' },
  },
  crimson: {
    wall: { ground: '#19191a', accent: '#ff5c60', onAccent: '#1a0002' },
    numbers: { id: 'press-red', paper: '#faf7f5', ink: '#19191a', accent: '#a6000b', muted: '#5e5757', onBand: '#fd8c7f' },
    lineup: { id: 'full-red', ground: '#8b0007', hi: '#ffcdc4', lo: '#ffffff', alt: '#ffb3a7', on: '#5c0004' },
  },
  prism: {
    wall: { ground: '#14123a', accent: '#a5b4fc', onAccent: '#171445' },
    numbers: { id: 'indigo-day', paper: '#eef1f7', ink: '#0f1222', accent: '#4f46e5', muted: '#424760', onBand: '#f9a8d4' },
    lineup: { id: 'indigo-glass', ground: '#3b2fb4', hi: '#bae6fd', lo: '#ffffff', alt: '#fbcfe8', on: '#2a1f80' },
  },
}
