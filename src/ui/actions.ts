import type { Action } from '../tetris/engine'

/** Cada botón está debajo de una pata de la mosca. */
export const ACTION_INFO: Record<Action, { label: string; color: string; leg: string | null }> = {
  left: { label: '← Izquierda', color: '#4da3ff', leg: 'T1_left' },
  right: { label: 'Derecha →', color: '#ff8a4d', leg: 'T1_right' },
  rotateCCW: { label: '↺ Girar', color: '#b57bff', leg: 'T2_left' },
  rotateCW: { label: 'Girar ↻', color: '#ff5fb0', leg: 'T2_right' },
  softDrop: { label: '↓ Bajar', color: '#4de0a0', leg: 'T3_left' },
  hardDrop: { label: '⤓ Soltar', color: '#ffd24d', leg: 'T3_right' },
  none: { label: '· Nada', color: '#6b7280', leg: null },
}
