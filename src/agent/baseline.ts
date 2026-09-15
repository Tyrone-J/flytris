// Referencia: una "mosca" que pulsa botones al azar, sin cerebro.

import { ACTIONS, TetrisEngine, mulberry32 } from '../tetris/engine'

export function randomBaseline(episodes: number, windowMs: number, gravityMs: number, maxDecisions = 20000, seed = 99) {
  const rng = mulberry32(seed)
  const engine = new TetrisEngine({ gravityMs, rng })
  let lines = 0, pieces = 0
  for (let ep = 0; ep < episodes; ep++) {
    engine.reset()
    for (let d = 0; d < maxDecisions && !engine.gameOver; d++) {
      engine.applyAction(ACTIONS[Math.floor(rng() * ACTIONS.length)])
      engine.tick(windowMs)
    }
    lines += engine.lines
    pieces += engine.piecesPlaced
  }
  return { lines: lines / episodes, pieces: pieces / episodes }
}
