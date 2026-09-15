// Referencia: una "mosca" sin cerebro que elige una colocación válida al azar para cada pieza.

import { TetrisEngine, mulberry32 } from '../tetris/engine'
import { listPlacements, teacherAction } from './planner'

export function randomBaseline(episodes: number, windowMs: number, gravityMs: number, maxDecisions = 20000, seed = 99) {
  const rng = mulberry32(seed)
  const engine = new TetrisEngine({ gravityMs, rng })
  let lines = 0, pieces = 0
  for (let ep = 0; ep < episodes; ep++) {
    engine.reset()
    let plan: { r: number; x: number } | null = null
    let steps = 0
    for (let d = 0; d < maxDecisions && !engine.gameOver; d++) {
      if (!plan) {
        const ps = listPlacements(engine)
        plan = ps.length ? ps[Math.floor(rng() * ps.length)] : { r: engine.piece.r, x: engine.piece.x }
        steps = 0
      }
      const before = engine.piecesPlaced
      engine.applyAction(steps++ > 15 ? 'hardDrop' : teacherAction(engine, plan))
      engine.tick(windowMs)
      if (engine.piecesPlaced !== before || engine.gameOver) plan = null
    }
    lines += engine.lines
    pieces += engine.piecesPlaced
  }
  return { lines: lines / episodes, pieces: pieces / episodes }
}
