# Flytris — Registro Técnico de Cambios y Arquitectura (Changelog)

Este documento detalla todas las mejoras arquitectónicas, subsistemas añadidos, optimizaciones biofísicas y correcciones implementadas en **Flytris**. Ha sido diseñado para que cualquier desarrollador o sistema de IA comprenda con precisión el funcionamiento actual del repositorio.

---

## Índice
1. [Resumen General del Sistema](#1-resumen-general-del-sistema)
2. [Subsistema de Audio Estilo TETR.IO](#2-subsistema-de-audio-estilo-tetrio)
3. [HUD de Telemetría Biológica en Tablero](#3-hud-de-telemetría-biológica-en-tablero)
4. [Ritmo, Deliberación y Control de Puntería](#4-ritmo-deliberación-y-control-de-puntería)
5. [Modo Turbo de Entrenamiento Rápido (18 piezas/s)](#5-modo-turbo-de-entrenamiento-rápido-18-piezas-s)
6. [Modo de Micro-Acciones Libres (Control Tecla por Tecla)](#6-modo-de-micro-acciones-libres-control-tecla-por-tecla)
7. [Corrección de Fugas de Memoria (OOM) y Autoguardado Blindado](#7-corrección-de-fugas-de-memoria-oom-y-autoguardado-blindado)
8. [Mapa de Archivos y Responsabilidades](#8-mapa-de-archivos-y-responsabilidades)

---

## 1. Resumen General del Sistema

**Flytris** combina la simulación biofísica de una red neuronal de **50.000 neuronas biológicas** (*Leaky Integrate-and-Fire* - LIF) extraídas del conectoma real de *Drosophila melanogaster* (FlyWire FAFB v783 / Shiu et al. 2024) con un motor de Tetris oficial (SRS guideline), visualización retinotópica, modelo 3D anatómico cinemático de la mosca (*flybody*, TuragaLab) y visualización volumétrica 3D del conectoma en Three.js.

Todo el cálculo neuronal pesado se delega a un **Web Worker dedicado** (`src/agent/agent.worker.ts`), permitiendo que la interfaz gráfica principal se ejecute a 60 FPS sin bloqueos.

---

## 2. Subsistema de Audio Estilo TETR.IO

### Implementación: [`src/sound.ts`](src/sound.ts) y [`public/sounds/`](public/sounds/)
- **Archivos de audio generados:** Se sintetizaron 8 archivos WAV (16-bit PCM, 44.1 kHz) con estética mecánica/electrónica similar a TETR.IO:
  - `rotate.wav`: barrido de frecuencia rápido y clic de conmutación.
  - `move.wav`: chasquido táctil de desplazamiento lateral.
  - `lock.wav`: impacto seco con pegada de sub-graves.
  - `clear1.wav` a `clear4.wav`: tonos armónicos progresivos para 1, 2, 3 y 4 líneas (Tetris fanfare).
  - `topout.wav`: barrido descendente disonante de derrota.
- **Arquitectura de baja latencia:**
  - Decodificación asíncrona mediante `AudioContext` de la Web Audio API con buffers en memoria (**latencia 0 ms**).
  - Generador de reserva (*fallback oscillator*) integrado por si los archivos estáticos aún están descargando.
  - Silenciado inteligente en `Train fast` (para no saturar a 20 decisiones/s) y conmutador `🔊 Audio / 🔇 Muted` persistente en `localStorage`.

---

## 3. HUD de Telemetría Biológica en Tablero

### Implementación: [`src/ui/BoardCanvas.tsx`](src/ui/BoardCanvas.tsx) y [`src/styles.css`](src/styles.css)
- **Diseño:** Superposición fija en la esquina superior izquierda sobre el canvas del tablero de Tetris:
  - **Línea 1 (Blanco terminal monospace):** `MALECNS v1.0 3D BIOLOGICAL CONNECTOME`
  - **Línea 2 (Verde brillante CPG):** `LOCOMOTOR CPG STEPPING WAVE [{actionState}]`
- **Estados telemetrizados:** Refleja en tiempo real el estado motor del agente (`[WALK]`, `[WALK LEFT]`, `[WALK RIGHT]`, `[ROTATE CW]`, `[ROTATE CCW]`, `[SOFT DROP]`, `[HARD DROP]`, `[THINKING]`, `[LOCK TARGET]`, `[REWARD]`, `[TOP OUT]`, `[STANDBY]`).

---

## 4. Ritmo, Deliberación y Control de Puntería

### Implementación: [`src/agent/agent.ts`](src/agent/agent.ts) y [`src/App.tsx`](src/App.tsx)
- **Fase de Pensamiento (`thinkingSteps`):** Al spawnear una pieza nueva, la mosca puede deliberar visualmente durante varias ventanas temporales antes de iniciar la cinemática de botones.
- **Fase de Puntería (`dropSteps`):** Una vez alineada sobre la columna objetivo, la mosca pausa brevemente para "fijar el objetivo" antes del drop fulminante, mejorando el realismo visual del agente.
- **Controles en Cabecera:**
  - `⏱ Pace` (100 ms – 600 ms): ajusta la velocidad de paso a paso en modo `▶ Watch`.
  - `🧠 Think` (1x, 2x, 4x, 6x): profundidad de deliberación del conectoma por pieza.

---

## 5. Modo Turbo de Entrenamiento Rápido (18 piezas/s)

### Implementación: [`src/agent/agent.ts`](src/agent/agent.ts), [`src/agent/agent.worker.ts`](src/agent/agent.worker.ts)
- **Problema previo:** En `Train fast`, cada micro-paso de desplazamiento y rotación ejecutaba 100 ms de las 50.000 neuronas biológicas (~10 millones de operaciones matemáticas por tecla), resultando en solo ~2.7 piezas/segundo (~25 min para 100 episodios).
- **Optimización Turbo (`instantPlacement`):**
  - En modo `fast`, el conectoma se simula **una única vez por pieza**.
  - Las rotaciones y desplazamientos mecánicos hasta el `hardDrop` se ejecutan instantáneamente en memoria.
  - **Rendimiento:** Aceleración medida de **~2.7 piezas/s a ~16-18 piezas/s** (**>6.3x de velocidad**).
  - 100 partidas completas se ejecutan en aproximadamente 3 a 4 minutos.

---

## 6. Modo de Micro-Acciones Libres (Control Tecla por Tecla)

### Implementación: [`src/agent/readout.ts`](src/agent/readout.ts), [`src/agent/agent.ts`](src/agent/agent.ts), [`src/ui/DecisionBars.tsx`](src/ui/DecisionBars.tsx)
- **Desacoplamiento de CPG restrictivo:** Se otorgó a la mosca la capacidad de evaluar y pulsar directamente cualquiera de los **7 botones físicos** en cada milisegundo:
  - `ACTIONS = ['left', 'right', 'rotateCW', 'rotateCCW', 'softDrop', 'hardDrop', 'none']`
  - La mosca tiene plena libertad para rotar a un lado y luego rotar al otro para rectificar, pulsar contra las paredes o dejar caer la pieza por gravedad (`none`).
- **Arquitectura Dual de Capas de Lectura en [`FlyAgent`](src/agent/agent.ts):**
  - `microReadout`: evalúa 7 salidas (botones físicos) para el modo libre.
  - `macroReadout`: evalúa 48 salidas (rotaciones × columnas) para el modo asistido clásico.
  - Selector en la UI: `🎮 Control: Libre (Micro-teclas) / Asistido (Macro CPG)`.
- **Aprendizaje por Refuerzo con Descuento Temporal ($\gamma = 0.95$):**
  - Al bloquear una pieza, la recompensa/castigo se propaga hacia atrás en el tiempo a todas las teclas pulsadas durante esa caída mediante gradiente de política REINFORCE con baseline.
- **Barras de Botones en Vivo:**
  - En modo micro, el componente `ColumnBars` se transforma dinámicamente en `ActionBars`, mostrando las probabilidades en vivo de los 7 botones con sus colores y símbolos (`←`, `→`, `↻`, `↺`, `↓`, `⤓`, `·`).

---

## 7. Corrección de Fugas de Memoria (OOM) y Autoguardado Blindado

### Implementación: [`src/agent/readout.ts`](src/agent/readout.ts), [`src/agent/agent.worker.ts`](src/agent/agent.worker.ts), [`src/App.tsx`](src/App.tsx)
- **Problema previo:** El navegador arrojaba *"Código de error: Memoria insuficiente"* y congelaba la pestaña durante entrenamientos rápidos o cuando la pestaña quedaba en segundo plano.
- **Causas resueltas:**
  1. **Ring Buffer Estático Preasignado:** Cada decisión en modo micro requería guardar un vector de estado de 9.433 floats (~37,7 KB). En `readout.ts` se implementó un búfer circular de 32 ranuras estáticas fijas (`trajX[slot].set(x)`). **Cero asignaciones de memoria nueva en tiempo de ejecución.**
  2. **Alivio de Tráfico en Segundo Plano:** En modo `fast`, se omite la generación y envío del buffer de 50.000 neuronas (`activity: new Uint8Array(0)`), evitando que la cola de mensajes IPC del navegador se sature cuando la pestaña está en segundo plano.
  3. **Respiro del Recolector de Basura:** Se incorporó una pausa de 5 ms en el bucle del worker para que el hilo de V8 ejecute Garbage Collection sin asfixiarse.
  4. **Límite de Historial:** Se acotó `agent.history` a 1.000 episodios para evitar crecimiento infinito en memoria e IndexedDB.
  5. **Autoguardado Inteligente Doble:**
     - Temporizador reducido de 2 minutos a **45 segundos**.
     - **Autoguardado por volumen:** Se guarda automáticamente en IndexedDB cada **25 episodios completados**, impidiendo la pérdida de progreso ante cierres accidentales.

---

## 8. Reinicio de Cerebro (Reset) y Blindaje contra Saturación de Pesos

### Implementación: [`src/agent/readout.ts`](src/agent/readout.ts), [`src/brain/lif.ts`](src/brain/lif.ts), [`src/storage.ts`](src/storage.ts), [`src/App.tsx`](src/App.tsx)
- **Problema diagnosticado tras 1.100 episodios estancados:**
  - Cuando un agente novato entrena sin maestro suficiente o en modo micro puro, acumula casi exclusivamente penalizaciones de derrota ($-3.0$) y penalizaciones por altura.
  - En el algoritmo REINFORCE, una racha prolongada de derrotas arrastra el *baseline* a valores profundamente negativos. Esto produce una inversión patológica de la ventaja (*advantage distortion*), donde jugadas mediocres que crean agujeros pero retrasan la muerte son recompensadas positivamente en comparación con el baseline negativo.
  - Además, sin regularización $L_2$, los pesos $W$ y sesgos $b$ de la capa de lectura se deforman y saturan, volviendo a la red "terca" e inmune a la exploración.
- **Mejoras y Estabilizadores Incorporados:**
  1. **Botón `🔄 Reset` en la Interfaz:** Permite reiniciar al agente a un estado virgen con un solo clic (con confirmación de usuario). Borra los pesos viciados de IndexedDB (`clearWeights()`), resetea las sinapsis plásticas del conectoma (`resetPlasticWeights()`), reinstancia la capa de lectura con pesos iniciales balanceados $W \sim \mathcal{U}(-0.005, 0.005)$ y limpia el historial.
  2. **Acotamiento del Baseline en Readout:** Se restringió el valor móvil del baseline a $[-2.0, 2.0]$. Esto evita matemáticamente el colapso del gradiente cuando el agente encadena muchas partidas perdidas.
  3. **Decaimiento de Pesos ($L_2$ Weight Decay):** Se añadió un factor de decaimiento continuo de $0.9999$ en cada actualización de gradiente en `push()`, garantizando que los pesos nunca diverjan hacia magnitudes extremas con miles de episodios.

---

## 9. Mapa de Archivos y Responsabilidades

| Archivo | Responsabilidad Principal |
|---|---|
| [`src/agent/agent.ts`](src/agent/agent.ts) | Orquestador del agente biológico: integra percepción retinotópica, red LIF, capas de lectura dual (micro/macro), recompensa biológica (azúcar/dopamina/amargo), control Turbo y reinicio de cerebro (`resetBrain()`). |
| [`src/agent/readout.ts`](src/agent/readout.ts) | Capa de lectura entrenable con REINFORCE + baseline acotado, regularización $L_2$, imitación de maestro y Ring Buffer estático de 32 ranuras con descuento $\gamma$. |
| [`src/agent/planner.ts`](src/agent/planner.ts) | Heurística del Maestro (Dellacherie/Lee), evaluación de colocaciones y cálculo de acciones motoras paso a paso. |
| [`src/agent/protocol.ts`](src/agent/protocol.ts) | Definición de mensajes tipados entre el hilo de interfaz (UI) y el Web Worker en segundo plano (`WorkerIn`, `WorkerOut`, `Frame`, `ControlMode`, `reset`). |
| [`src/agent/agent.worker.ts`](src/agent/agent.worker.ts) | Hilo de ejecución dedicado en segundo plano para la simulación neuronal y el bucle de entrenamiento sin congelar la UI. |
| [`src/storage.ts`](src/storage.ts) | Persistencia en IndexedDB (`saveWeights`, `loadWeights`, `clearWeights`). |
| [`src/sound.ts`](src/sound.ts) | Motor de audio nativo con Web Audio API para efectos de sonido de latencia cero estilo TETR.IO. |
| [`src/tetris/engine.ts`](src/tetris/engine.ts) | Motor de Tetris Guideline completo con sistema de rotación SRS estándar, SRS+, SRS 180°, hold y generador 7-bag. |
| [`src/brain/lif.ts`](src/brain/lif.ts) | Simulador biofísico *Leaky Integrate-and-Fire* de 50.000 neuronas con sinapsis alfa, retardo axónico, plasticidad dopaminérgica KC→MBON y reinicio de pesos plásticos. |
| [`src/ui/BoardCanvas.tsx`](src/ui/BoardCanvas.tsx) | Renderizado 2D del tablero de juego y **HUD de telemetría neurobiológica MaleCNS / CPG**. |
| [`src/ui/DecisionBars.tsx`](src/ui/DecisionBars.tsx) | Barras de probabilidades en tiempo real (probabilidades de columnas en macro, o probabilidades de los 7 botones físicos en micro). |
| [`src/App.tsx`](src/App.tsx) | Componente raíz de React con la barra de herramientas, controles de ritmo, selector de modo de control, audio, botón de Reset y autoguardado inteligente. |
| [`public/sounds/`](public/sounds/) | Archivos WAV de alta fidelidad para rotación, movimiento, bloqueo, limpieza de líneas y derrota. |
