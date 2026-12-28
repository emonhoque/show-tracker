import { createContext, useContext, useSyncExternalStore } from 'react'
import { hasLook } from '@/lib/journal/edit'
import type { CardLayout, ColorName, TextPiece } from '@/lib/journal/document'
import { colorsOf } from '@/lib/journal/draw/card'
import type { Editor, EditorState } from './session'

export interface Tools {
  editor: Editor
  /** Opens the device's own picker of photos. */
  pick: () => void
  /** 1100 px and wider: the tools stand on both sides. */
  wide: boolean
  /** Whether new photos can be saved, or why not. */
  full: 'member' | 'store' | null
  surprise: () => void
}
const ToolsContext = createContext<Tools | null>(null)
export const ToolsProvider = ToolsContext.Provider
export function useTools(): Tools & { state: EditorState } {
  const tools = useContext(ToolsContext)!
  return { ...tools, state: useSyncExternalStore(tools.editor.subscribe, tools.editor.read, tools.editor.read) }
}

const COLOR_NAMES: Record<string, string> = {
  ink: 'Main color', accent: 'Second color', paper: 'Paper color', soft: 'Soft color',
  '#ffffff': 'White', '#141210': 'Black', '#d8432b': 'Red', '#f2b33d': 'Yellow', '#2f7d5b': 'Green', '#2445cf': 'Blue', '#d9266f': 'Pink', '#8a6a4a': 'Brown',
}
export const COLORS = Object.entries(COLOR_NAMES).map(([id, name]) => ({ id, name }))
export const swatch = (layout: CardLayout, color: ColorName) => ({ '--jc-color': colorsOf(layout)(color) }) as React.CSSProperties

export const isAll = (piece: TextPiece, key: 'b' | 'i') => piece.runs.every((run) => run[key]) && hasLook(piece, key, 0, Infinity)
