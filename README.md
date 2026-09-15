# Flytris

Una mosca de la fruta con su **conectoma real** (FlyWire) jugando Tetris en el navegador. Ve el tablero,
piensa con una red de 50.000 neuronas integrate-and-fire, pulsa los botones de un control con las patas
y, cuando limpia una línea, recibe una "sensación buena": se estimulan sus neuronas de azúcar y de dopamina.

## Puesta en marcha

```bash
npm install
python -m pip install pandas pyarrow numpy
npm run data      # descarga FlyWire + modelo 3D y genera public/connectome y public/fly
npm run dev       # http://localhost:5173
```

Otros comandos:

| Comando | Qué hace |
|---|---|
| `npm test` | Tests del motor de Tetris y del simulador LIF |
| `npx vite-node scripts/diagnose.ts` | Velocidad del cerebro y si la vista y el azúcar llegan a las neuronas de salida |
| `npm run train -- --episodes 20 --hint 40` | Entrena sin interfaz (maestro en el 40 % de las piezas) y compara con pulsar botones al azar |
| `python scripts/build_connectome.py --probe` y `npx vite-node scripts/probe-visual.ts` | Prueba en el cerebro completo qué tipos visuales propagan la señal |

## Cómo funciona

```
Tablero ─► neuronas visuales Tm20/Tm4/Tm3 (tasas Poisson)
              │
      red LIF de 50k neuronas FlyWire (Web Worker, parámetros de Shiu et al. 2024)
              │
recompensa ─► neuronas de azúcar + PAM ─► dopamina ─► plasticidad KC→MBON
              │
spikes de descendentes + MBON + proyección visual ─► capa de lectura ─► colocación de la pieza ─► botones ─► Tetris
```

- **Conectoma**: `scripts/build_connectome.py` toma el conectoma v783 (138.639 neuronas, 15 M conexiones),
  marca como entradas las neuronas visuales y gustativas y como salidas las descendentes, MBON, PAM y células de
  Kenyon, y se queda con las 50.000 neuronas en los caminos más cortos entre ellas.
- **Simulador** (`src/brain/lif.ts`): mismo modelo que Shiu et al. (V_reposo −52 mV, umbral −45 mV,
  τ 20 ms, sinapsis α de 5 ms, 0,275 mV por sinapsis, retardo 1,8 ms), con paso de 0,5 ms.
- **Vista** (`src/agent/encoder.ts`): cada celda del tablero se proyecta sobre neuronas columnares de la médula
  ordenadas por su posición en el ojo.
- **Recompensa** (`src/agent/agent.ts`): +1/3/5/8 por 1-4 líneas, −2 al perder y pistas pequeñas y desactivables
  por huecos y altura. Positiva → azúcar + PAM; negativa → neuronas de amargo.
- **Decisión por pieza** (`src/agent/agent.ts`): con cada pieza nueva, la mosca mira el tablero, su cerebro corre
  100 ms y una capa de lectura (spikes de neuronas descendentes, MBON y de proyección visual → 48 colocaciones:
  4 giros × 12 columnas) decide dónde va la pieza. Después pulsa un botón por ventana (girar, mover, soltar) para
  llevarla ahí, con el cerebro corriendo todo el tiempo. La recompensa llega al bloquear la pieza.
- **Aprendizaje**: la dopamina medida en las PAM deprime las sinapsis KC→MBON activas (regla de tres factores),
  y la capa de lectura se entrena con REINFORCE usando la misma recompensa.
- **Maestro** (`src/agent/planner.ts`): en lecciones de 10 piezas seguidas (control "Teacher", 30 % de las piezas
  por defecto) un jugador clásico (heurística de Dellacherie) le enseña dónde va la pieza; la mosca la lleva ahí,
  siente la recompensa y copia la decisión (imitación). Las líneas se cuentan por separado: "solas" y "con maestro".
- **Cerebro en vivo** (`src/scene/BrainView.tsx`): las 50.000 neuronas en su posición anatómica real
  (`public/connectome/neurons.bin`), coloreadas por grupo y encendidas según sus spikes en cada decisión.
- **Mosca 3D** (`src/scene/FlyModel.tsx`): modelo de flybody reconstruido desde su MJCF. Cada botón está bajo
  una pata.

## Limitaciones

- **La vista entra por la médula, no por el ojo.** En un modelo de spikes, estimular los fotorreceptores o la
  lámina no llega a las neuronas descendentes: sus señales reales son graduadas e inhibitorias.
  `scripts/probe-visual.ts` lo mide.
- **Las células de Kenyon no responden a la vista en este modelo**, porque reciben sobre todo olfato. La
  plasticidad dopaminérgica ocurre, pero la asociación "lo que veo → qué botón" la aprende sobre todo la capa de
  lectura, que es artificial.
- **Aprende despacio.** El éxito realista es superar a pulsar botones al azar, no jugar como una persona.

## Datos y licencias

- **FlyWire FAFB v783**: Dorkenwald et al. 2024 y Schlegel et al. 2024 (*Nature*). Revisa los términos de uso de
  FlyWire (codex.flywire.ai) antes de un uso comercial.
- **Modelo de conectividad y parámetros**: Shiu et al. 2024, *Nature*
  (github.com/philshiu/Drosophila_brain_model, GPL-2.0).
- **Modelo 3D de la mosca**: flybody, Vaxenburg et al. (github.com/TuragaLab/flybody, Apache-2.0).
- **Motor de Tetris**: `reference/TetrisGameRefactor.tsx` (original), extraído en `src/tetris/engine.ts`.

El cerebro macho del blog de Google (MaleCNS, male-cns.janelia.org) está disponible en formato Feather. No se
usa aquí porque el modelo de simulación validado de Shiu et al. está hecho sobre FlyWire.
