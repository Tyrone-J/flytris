# Flytris

Una mosca de la fruta con su **conectoma biológico real** (FlyWire FAFB v783) jugando Tetris en el navegador web. Ve el tablero con su visión retinotópica, procesa la información con una red neuronal de **50.000 neuronas biológicas** *integrate-and-fire*, pulsa los botones de un control 3D con sus patas biomecánicas y aprende mediante refuerzo dopaminérgico y plasticidad sináptica cuando limpia líneas de bloques.

---

## 🚀 Puesta en marcha

Necesitas **Node.js 22.12 o superior** (22, 24 o 26+) y **Python 3.11 o superior**. Probado con Node 24 y Python 3.14.

```bash
npm install
python -m pip install -r requirements.txt
npm run data      # Descarga FlyWire + modelo 3D (~270 MB) y genera public/connectome y public/fly
npm run dev       # Inicia la aplicación en http://localhost:5173
```

En Linux y macOS, crea antes un entorno virtual. Sin él, `pip` suele negarse a instalar y puede no existir el comando `python`, que usa `npm run data`:

```bash
python3 -m venv .venv
source .venv/bin/activate
```

El conectoma, el modelo 3D y los pesos preentrenados **no están en el repositorio**:

- `npm run data` descarga versiones fijas (commits concretos) de los datos, para que a todos les salga el mismo cerebro.
- Sin pesos preentrenados la app funciona igual, pero la mosca empieza sin saber jugar. Para generarlos, usa `scripts/imitate.ts` (ver la tabla).

### Comandos útiles

| Comando | Descripción |
|---|---|
| `npm test` | Ejecuta la suite de pruebas unitarias (motor de Tetris, simulador LIF, planificador). |
| `npx tsc --noEmit` | Verificación estricta de tipos de TypeScript. |
| `npx vite-node scripts/diagnose.ts` | Diagnostica la velocidad de disparo del cerebro y la propagación sensorial a neuronas de salida. |
| `npm run train -- --episodes 20 --hint 40` | Entrena sin interfaz gráfica (modo headless) y compara con una línea base aleatoria. |
| `python scripts/build_connectome.py --probe` | Prueba en el cerebro completo qué tipos visuales propagan la señal. |
| `npx vite-node scripts/imitate.ts --mode micro --pieces 600 --iters 2` | Entrena la lectura por imitación offline (DAgger, Adam) y guarda `public/weights/micro.bin`; la app lo carga sola al arrancar. |
| `npm run train -- --mode micro --load public/weights/micro.bin --episodes 20` | Evalúa/continúa con pesos preentrenados. |
| `npx vite-node scripts/check-feelings.ts` | Comprueba qué siente la mosca por pieza (azúcar/amargo/nada) y que PAM y PPL1 responden en el sentido correcto. |
| `npx vite-node scripts/compare-brains.ts --label side --readout all` | Mide cuánta información del tablero llega a la lectura (compara cerebros, tasas, ventanas). |

---

## 🧠 Arquitectura y Funcionamiento

```
Tablero (20×10) ──► Neuronas visuales retinotópicas Tm20 / Tm4 / Tm3 (tasas Poisson)
                          │
       Red LIF de 50.000 neuronas reales FlyWire (Web Worker, Shiu et al. 2024)
                          │
  Recompensa ──► Gusto dulce/azúcar + Neuronas PAM ──► Dopamina ──► Plasticidad sináptica KC→MBON
                          │
  Actividad de las 50.000 neuronas + mapa retinotópico (retina, lóbulo óptico) ──► Capa de lectura entrenable
                          │
                 Decisión del Agente:
     ┌────────────────────┴────────────────────┐
     ▼                                         ▼
Modo Teclas libres (por defecto)          Modo Colocación
7 botones físicos individuales            48 colocaciones posibles
(←, →, ↻, ↺, ↓, ⤓, ·)                     (4 giros × 12 columnas)
Una tecla cada 100 ms                     Teclas hasta llegar al objetivo
     │                                         │
     └────────────────────┬────────────────────┘
                          ▼
            Botones pulsados por las patas ──► Motor Tetris Guideline (SRS)
```

1. **Conectoma Biofísico**: `scripts/build_connectome.py` procesa el conectoma completo v783 (138.639 neuronas, 15 M de sinapsis) y extrae las 50.000 neuronas más conectadas entre los sistemas sensoriales y motores.
2. **Simulador Neuronal LIF (`src/brain/lif.ts`)**: Modelo *Leaky Integrate-and-Fire* biofísicamente validado (Shiu et al. 2024, *Nature*):
   - $V_{reposo} = -52\text{ mV}$, $V_{umbral} = -45\text{ mV}$, $\tau_m = 20\text{ ms}$, sinapsis $\alpha$ de $5\text{ ms}$, retardo axónico de $1.8\text{ ms}$ y paso de integración $dt = 0.5\text{ ms}$.
   - Se ejecuta en un **Web Worker dedicado** (`src/agent/agent.worker.ts`) a 60 FPS sin ralentizar la interfaz.
3. **Percepción Visual (`src/agent/encoder.ts`)**: Proyección retinotópica del tablero y la pieza activa en ojos izquierdo y derecho sobre neuronas columnares de la médula.
4. **Sistema de Recompensa y Dopamina (`src/agent/agent.ts`)**:
   - Limpiar líneas (+1, +3, +5, +8 puntos) estimula neuronas gustativas de azúcar y neuronas dopaminérgicas *PAM*.
   - La dopamina activa una regla de plasticidad de tres factores (STDP + dopamina) en las sinapsis *KC→MBON* del cuerpo pedunculado (*mushroom body*).
   - Perder la partida (*top-out*) estimula receptores de sabor amargo.
5. **Maestro Clásico (`src/agent/planner.ts`)**: Heurística de Tetris Dellacherie/Lee (control `🎓 Teacher`, 30%–40% recomendado) que interviene en lecciones de 10 piezas para guiar a la mosca y enseñarle por imitación directa.

---

## 🎮 Nuevas Características y Sistemas

### 1. Modos de control: Teclas libres (por defecto) vs Colocación
- **Modo Libre (Micro-teclas):** La mosca tiene **libertad absoluta** para evaluar y pulsar de forma independiente cualquiera de los **7 botones físicos** (`left`, `right`, `rotateCW`, `rotateCCW`, `softDrop`, `hardDrop`, `none`). Puede girar hacia un lado y luego hacia el otro para deshacer, empujar contra la pared o dejar caer la pieza con la gravedad.
- **Aprendizaje por Trayectoria con Descuento Temporal ($\gamma = 0.95$):** En modo micro, un búfer registra la secuencia de teclas durante la caída de cada pieza; al bloquearse o limpiar líneas, la recompensa se retropropaga con descuento a todas las acciones que contribuyeron a la jugada.
- **Modo Colocación:** el cerebro decide una vez por pieza la columna y el giro (48 opciones) y la mosca pulsa las teclas para llegar ahí. Aprende más rápido porque la recompensa es por decisión.
- **Lectura de todo el cerebro:** la capa de lectura ve la actividad de las 50.000 neuronas, incluidas las visuales de entrada (sin ellas la forma de la pieza casi no se distingue y la mosca no puede jugar). Con solo DN+MBON+VPN casi no llegaba información del tablero (`scripts/compare-brains.ts`: decodificar qué mitad está más llena pasa del 68% al 94%). El cerebro completo de 138k neuronas **no** aporta más información y es 2,7× más lento, por eso se mantiene el subconjunto de 50k.
- **Lectura con capa oculta y entrada dispersa (`src/agent/readout.ts`):** 50k entradas → 128 unidades ReLU → salidas. La relación "pieza + tablero → tecla" no es lineal; como solo ~1-2k neuronas disparan por ventana, el cálculo recorre solo las activas. Además ve una **memoria corta** (traza de spikes con decaimiento 0,5 por ventana) para saber qué acaba de hacer.
- **Imitación offline (`scripts/imitate.ts`):** graba (actividad → decisión del maestro) mientras juega, entrena en lote con Adam y, en vueltas siguientes, conduce la mosca y el maestro solo etiqueta (DAgger). Los pesos van a `public/weights/<modo>.bin` y la app los usa como punto de partida.
- **Lectura convolucional (`src/agent/readout.ts`):** además de la rama global, una rama conv (3×3 ×16 → 3×3 ×32) lee un mapa retinotópico de 4 canales × 20 × 10: retina (tablero, pieza, sombra) y las ~16k neuronas del lóbulo óptico con campo receptivo conocido (`rf` en `io.json`, calculado por `build_connectome.py` a partir de sus sinapsis directas desde la retina). Aprende "forma + hueco" una sola vez para todas las posiciones. Los pesos antiguos (sin rama conv) se cargan igual, con la rama conv a cero.
- **Moscas con nombre (`🪰 Flies`):** guarda la mosca actual con un nombre en IndexedDB, carga una guardada o una preentrenada (`public/weights/manifest.json`, lo escribe `scripts/imitate.ts`). Así entrenar otra mosca no borra la buena. El autoguardado sigue escribiendo en "latest".
- **Galería de mapas (`🗺️ Training maps`):** elige con qué mapas (bloques grises) practica la mosca; `src/agent/drills.ts` trae 12 mapas más el aleatorio.
- **Ejercicios (`🏋️ Drills`):** una fracción de partidas empieza con 1-4 filas casi llenas y un hueco de 1-3 columnas: la recompensa llega cada pocas piezas. No cuentan en la gráfica de aprendizaje.
- **Maestro de fondo (solo teclas):** control `🫥 Background`; en cada pulsación la lectura recibe una corrección débil hacia la tecla del maestro, también fuera de las lecciones.
- **Sensaciones:** una pieza limpia no se siente; una línea sabe a azúcar (neuronas de azúcar + PAM, dopamina de recompensa); un hueco, una torre alta o perder saben a amargo (neuronas de amargo + PPL1, dopamina de castigo). La señal de dopamina que modifica el cuerpo pedunculado es PAM − PPL1, con signo.
- **Visualización en Vivo (`src/ui/DecisionBars.tsx`):** Barras interactivas con las probabilidades en vivo de los 7 botones físicos con sus símbolos y colores.

### 2. Modo Turbo de Entrenamiento Rápido (`⚡ Train fast`)
- Sin animación ni pausas; el cerebro corre tan rápido como puede. En modo Colocación además se simula una sola ventana por pieza (~15 piezas/s); en modo Teclas libres cada tecla necesita su ventana de cerebro (~2-3 piezas/s).

### 3. Motor de Audio Estilo TETR.IO (`src/sound.ts`)
- Sonidos con Web Audio API para rotaciones, desplazamientos, impactos secos de bloqueo, campanillas armónicas por líneas (single, double, triple, tetris) y derrota.
- Control en cabecera `🔊 Audio / 🔇 Muted` persistente en `localStorage`.

### 4. HUD de Telemetría Biológica en Tablero (`src/ui/BoardCanvas.tsx`)
- Superposición tipo terminal en la esquina superior izquierda del tablero:
  - `FLYWIRE CONNECTOME · 50k NEURONS`
  - `FLY STATE [...]` (muestra en tiempo real si camina, rota, apunta, delibera o bloquea).

### 5. Controles de Ritmo y Deliberación
- `⏱ Pace` (100–600 ms): velocidad de paso a paso en modo visualización.
- `🧠 Think`: tiempo biológico de deliberación del cerebro al spawnear una pieza.

### 6. Cero Fugas de Memoria y Autoguardado Inteligente Doble
- **Ring Buffer Estático:** La trayectoria de decisiones utiliza un búfer circular fijo de 32 ranuras con **cero asignaciones de memoria nuevas** en tiempo de ejecución.
- **Prevención de congelamiento OOM:** Tráfico de red reducido en segundo plano y pausas de respiración para el recolector de basura.
- **Autoguardado Seguro:** Guarda automáticamente en IndexedDB cada **45 segundos** y además **cada 25 partidas completadas**. Guarda lo aprendido en los dos modos de control (Teclas libres y Colocación).

Para un desglose técnico detallado de todas las modificaciones y archivos, consulta el archivo [CHANGELOG.md](CHANGELOG.md).

---

## 📊 Resultados

Líneas por partida jugando sola, sin maestro ni ejercicios:

| Jugador | Líneas por partida |
|---|---|
| Mosca en modo Colocación (preentrenada, 3 × 3000 piezas) | ~0,5 |
| Mosca en modo Teclas libres (preentrenada, 3 × 700 piezas) | ~0,1 |
| Colocaciones al azar (300 partidas) | ~0,01 |

Aprende y supera claramente al azar, pero **todavía juega mal**: el maestro clásico limpia unas 190 líneas en 500 piezas y casi nunca pierde.

---

## 🔬 Limitaciones Científicas

- **La vista entra por la médula, no por los fotorreceptores.** En un modelo de spikes puramente biofísico, estimular los fotorreceptores o la lámina no llega con suficiente fuerza a las neuronas descendentes porque las señales biológicas reales en esas capas son graduadas e inhibitorias.
- **Células de Kenyon y modalidad sensorial.** Las KC en la biología real responden mayoritariamente al olfato. La plasticidad dopaminérgica KC→MBON se simula con precisión, pero el mapeo visual fino depende principalmente de la capa de lectura motora.
- **Velocidad biológica de aprendizaje.** Una red biológica real requiere cientos de experiencias repetidas con refuerzo para estabilizar pesos sinápticos; por ello se recomienda utilizar al Maestro (`🎓 Teacher`) entre 30% y 50% durante las fases iniciales.

---

## 📄 Datos y Licencias

El código de este repositorio se publica con licencia [MIT](LICENSE). La licencia no cubre los datos de terceros, que no están incluidos: `npm run data` los descarga de sus fuentes originales, y cada uno tiene sus propias condiciones.

- **Conectoma FlyWire FAFB v783**: [Dorkenwald et al. 2024](https://doi.org/10.1038/s41586-024-07558-y) y [Schlegel et al. 2024](https://doi.org/10.1038/s41586-024-07686-5) (*Nature*). Las [normas de FlyWire](https://flywire.ai/guidelines) indican CC BY-NC 4.0 (uso no comercial) y el [registro de Zenodo](https://zenodo.org/records/10676866), CC BY 4.0. Las [anotaciones](https://github.com/flyconnectome/flywire_annotations) no indican licencia. Consúltalo con ellos antes de redistribuir `public/connectome/` (por ejemplo, en una demo en línea) o de darle un uso comercial.
- **Modelo y parámetros biofísicos**: [Shiu et al. 2024](https://doi.org/10.1038/s41586-024-07763-9), *Nature* ([github.com/philshiu/Drosophila_brain_model](https://github.com/philshiu/Drosophila_brain_model), MIT, © 2023 Philip Shiu y Nico Spiller).
- **Modelo 3D de la mosca**: flybody, [Vaxenburg et al. 2025](https://doi.org/10.1038/s41586-025-09029-4), *Nature* ([github.com/TuragaLab/flybody](https://github.com/TuragaLab/flybody), Apache-2.0).
- **Motor de Tetris**: TypeScript, con rotación SRS (`src/tetris/engine.ts`). Sale de un juego anterior de Jhinta, en cuyas primeras versiones colaboró [jdkrx](https://github.com/jdkrx).

Proyecto experimental sin relación con The Tetris Company ni con TETR.IO, ni respaldado por ellos. Tetris es una marca registrada de sus propietarios.
