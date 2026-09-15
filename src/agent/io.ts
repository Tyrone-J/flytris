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
    KC: number[]
    MBON: number[]
    DN: number[]
    DNa01: number[]
    DNa02: number[]
    DNp01: number[]
    MDN: number[]
  }
  retinas: Record<'board_left' | 'board_right' | 'piece_left' | 'piece_right' | 'ghost_left' | 'ghost_right', Grid>
  rootIds: string[]
  cellTypes: string[]
}
