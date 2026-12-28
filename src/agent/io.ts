// Formato de public/connectome/io.json (lo genera scripts/build_connectome.py).

export type Grid = number[][][] // [fila][columna] → índices de neuronas

export interface ConnectomeIO {
  n: number
  nnz: number
  source: string
  grid: [number, number]
  groups: {
    sugar: number[]
    bitter: number[]
    PAM: number[]
    /** Dopamina de castigo (PPL1): la contraparte aversiva de las PAM. */
    PPL1: number[]
    KC: number[]
    MBON: number[]
    DN: number[]
    /** Neuronas de proyección visual (LC, LPLC…): del lóbulo óptico al cerebro central. */
    VPN: number[]
    DNa01: number[]
    DNa02: number[]
    DNp01: number[]
    MDN: number[]
  }
  retinas: Record<'board_left' | 'board_right' | 'piece_left' | 'piece_right' | 'ghost_left' | 'ghost_right', Grid>
  /** Neuronas no visuales con campo receptivo retinotópico (celda del tablero de la que reciben sinapsis directas). */
  rf?: { idx: number[]; row: number[]; col: number[] }
  rootIds: string[]
  cellTypes: string[]
}
