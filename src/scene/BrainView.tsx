// El cerebro de la mosca en 3D: cada punto es una neurona real de FlyWire en su posición
// anatómica; se enciende cuando dispara en la simulación.

import { memo, useMemo, useRef, type MutableRefObject } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import * as THREE from 'three'

export interface NeuronCloud {
  n: number
  positions: Float32Array
  groups: Uint8Array
  radius: number
}

export const GROUP_NAMES = ['other', 'visual', 'Kenyon', 'MBON', 'PAM (reward DA)', 'descending', 'sugar', 'bitter', 'PPL1 (punish DA)']
const GROUP_COLORS = ['#3d4a66', '#4da3ff', '#a06bff', '#ff5fd6', '#ffcc33', '#3ddc97', '#9be86b', '#ff5252', '#ff8c42']
  .map((c) => new THREE.Color(c))

export async function loadNeurons(): Promise<NeuronCloud> {
  const res = await fetch(`${import.meta.env.BASE_URL}connectome/neurons.bin`)
  if (!res.ok) throw new Error('Could not load neurons.bin; run "npm run data"')
  const buf = await res.arrayBuffer()
  const dv = new DataView(buf)
  const n = dv.getUint32(4, true)
  const positions = new Float32Array(buf, 8, n * 3)
  const groups = new Uint8Array(buf, 8 + n * 12, n)
  let r2 = 0
  for (let i = 0; i < n; i++) r2 = Math.max(r2, positions[i * 3] ** 2 + positions[i * 3 + 1] ** 2 + positions[i * 3 + 2] ** 2)
  return { n, positions, groups, radius: Math.sqrt(r2) }
}

function Cloud({ cloud, activity }: { cloud: NeuronCloud; activity: MutableRefObject<Uint8Array | null> }) {
  const geom = useMemo(() => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(cloud.positions, 3))
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(cloud.n * 3), 3))
    return g
  }, [cloud])
  const glow = useMemo(() => new Float32Array(cloud.n), [cloud])
  const ref = useRef<THREE.Points>(null)

  useFrame((_, dt) => {
    const act = activity.current
    const col = geom.getAttribute('color') as THREE.BufferAttribute
    const arr = col.array as Float32Array
    // Cada neurona está apagada (solo una silueta tenue) hasta que dispara; un spike la enciende
    // del todo y se apaga en ~0,4 s si no vuelve a disparar.
    const decay = Math.exp(-dt * 7)
    for (let i = 0; i < cloud.n; i++) {
      let g = glow[i] * decay
      if (act) { const a = Math.min(1, act[i] / 2); if (a > g) g = a }
      glow[i] = g
      const c = GROUP_COLORS[cloud.groups[i]]
      const k = 0.035 + 0.965 * g
      arr[i * 3] = c.r * k; arr[i * 3 + 1] = c.g * k; arr[i * 3 + 2] = c.b * k
    }
    // La actividad ya se ha "consumido": si no llega otro frame, todo se apaga.
    activity.current = null
    col.needsUpdate = true
  })

  return (
    <points ref={ref} geometry={geom}>
      <pointsMaterial size={cloud.radius / 70} vertexColors sizeAttenuation transparent opacity={0.9} blending={THREE.AdditiveBlending} depthWrite={false} />
    </points>
  )
}

// memo: la nube (600 KB de posiciones) no debe volver a renderizarse con cada fotograma; en desarrollo
// React clona las props para medir rendimiento y acababa en "out of memory".
export const BrainView = memo(function BrainView({ cloud, activity }: { cloud: NeuronCloud | null; activity: MutableRefObject<Uint8Array | null> }) {
  const r = cloud?.radius ?? 400
  return (
    <Canvas camera={{ position: [0, r * 0.3, -r * 1.55], near: 1, far: r * 20, fov: 40 }} dpr={[1, 2]}>
      <color attach="background" args={['#07080c']} />
      {cloud && <Cloud cloud={cloud} activity={activity} />}
      <OrbitControls autoRotate autoRotateSpeed={0.6} enablePan={false} minDistance={r * 0.6} maxDistance={r * 5} />
    </Canvas>
  )
})

export function BrainLegend() {
  return (
    <div className="legend">
      {GROUP_NAMES.map((name, i) => (
        <span key={name}><i style={{ background: `#${GROUP_COLORS[i].getHexString()}` }} />{name}</span>
      ))}
    </div>
  )
}
