import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import { OrbitControls, RoundedBox, Sparkles } from '@react-three/drei'
import * as THREE from 'three'
import type { Action } from '../tetris/engine'
import { ACTIONS } from '../tetris/engine'
import { ACTION_INFO } from '../ui/actions'
import { FlyModel, type ClawPositions } from './FlyModel'

const BUTTON_R = 0.2

function Button({ position, color, pressed }: { position: THREE.Vector3; color: string; pressed: boolean }) {
  const ref = useRef<THREE.Mesh>(null)
  const light = useRef<THREE.PointLight>(null)
  useFrame((_, dt) => {
    const m = ref.current
    if (!m) return
    const k = Math.min(1, dt * 25)
    m.position.y += ((pressed ? position.y - 0.05 : position.y) - m.position.y) * k
    const mat = m.material as THREE.MeshStandardMaterial
    mat.emissiveIntensity += ((pressed ? 2.2 : 0.35) - mat.emissiveIntensity) * k
    if (light.current) light.current.intensity += ((pressed ? 3 : 0) - light.current.intensity) * k
  })
  return (
    <group>
      <mesh ref={ref} position={position} castShadow receiveShadow>
        <cylinderGeometry args={[BUTTON_R, BUTTON_R * 1.08, 0.1, 40]} />
        <meshPhysicalMaterial color={color} emissive={color} emissiveIntensity={0.35} roughness={0.3} clearcoat={0.8} />
      </mesh>
      {/* Anillo de luz alrededor del botón */}
      <mesh position={[position.x, position.y - 0.045, position.z]} rotation-x={-Math.PI / 2}>
        <ringGeometry args={[BUTTON_R * 1.12, BUTTON_R * 1.3, 48]} />
        <meshBasicMaterial color={color} transparent opacity={0.35} />
      </mesh>
      <pointLight ref={light} position={[position.x, position.y + 0.25, position.z]} color={color} intensity={0} distance={1.6} />
    </group>
  )
}

/** Chispas de premio: visibles solo mientras no haya pasado `until`. */
function RewardSparkles({ until }: { until: MutableRefObject<number> }) {
  const ref = useRef<THREE.Group>(null)
  useFrame(() => {
    if (ref.current) ref.current.visible = performance.now() < until.current
  })
  return (
    <group ref={ref} visible={false}>
      <Sparkles count={50} scale={[2.5, 1.5, 2.5]} position={[0, 0.2, 0]} size={6} speed={2} color="#ffd866" />
    </group>
  )
}

/** Control: una placa con un botón bajo cada pata de la mosca. */
function Controller({ claws, pressed }: { claws: ClawPositions; pressed: Action | null }) {
  const pts = Object.values(claws)
  const minY = Math.min(...pts.map((p) => p.y))
  const xs = pts.map((p) => p.x), zs = pts.map((p) => p.z)
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cz = (Math.min(...zs) + Math.max(...zs)) / 2
  const w = Math.max(...xs) - Math.min(...xs) + 1.3, d = Math.max(...zs) - Math.min(...zs) + 1.3
  const plateTop = minY - 0.1
  return (
    <group>
      <RoundedBox args={[w, 0.24, d]} radius={0.1} position={[cx, plateTop - 0.12, cz]} receiveShadow castShadow>
        <meshPhysicalMaterial color="#1a1d26" roughness={0.45} clearcoat={0.6} clearcoatRoughness={0.3} />
      </RoundedBox>
      <RoundedBox args={[w + 0.16, 0.06, d + 0.16]} radius={0.03} position={[cx, plateTop - 0.25, cz]} receiveShadow>
        <meshStandardMaterial color="#2a2f3d" roughness={0.6} />
      </RoundedBox>
      {ACTIONS.map((a) => {
        const leg = ACTION_INFO[a].leg
        const claw = leg ? claws[leg] : null
        if (!claw) return null
        const pos = claw.clone()
        pos.y = plateTop + 0.05
        return <Button key={a} position={pos} color={ACTION_INFO[a].color} pressed={pressed === a} />
      })}
    </group>
  )
}

export function FlyScene({ action, pressSeq, cleared }: { action: Action | null; pressSeq: number; cleared: number }) {
  const [claws, setClaws] = useState<ClawPositions | null>(null)
  const [pressed, setPressed] = useState<Action | null>(null)
  const sparkUntil = useRef(0)
  const onTap = useCallback((a: Action, down: boolean) => setPressed(down ? a : null), [])

  // Chispas doradas solo al limpiar una línea; desaparecen en menos de 1 s (reloj, no estado de React).
  useEffect(() => {
    if (cleared > 0) sparkUntil.current = performance.now() + 800
  }, [cleared, pressSeq])

  return (
    <Canvas
      shadows
      camera={{ position: [3.9, 2.4, 4.4], fov: 36 }}
      dpr={[1, 2]}
      gl={{ toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.05, antialias: true }}
    >
      <color attach="background" args={['#0b0d13']} />
      <fog attach="fog" args={['#0b0d13', 9, 16]} />
      <hemisphereLight args={['#c9d6ff', '#20160f', 0.35]} />
      <directionalLight position={[4, 6, 3]} intensity={2.4} color="#ffe7cc" castShadow shadow-mapSize={[2048, 2048]} shadow-bias={-0.0005} />
      <directionalLight position={[-4, 2, -2]} intensity={0.7} color="#6f9dff" />
      <spotLight position={[-2, 5, -5]} intensity={12} angle={0.45} penumbra={0.8} color="#ffffff" target-position={[0, 0, 0]} />
      <FlyModel action={action} pressSeq={pressSeq} cleared={cleared} onReady={setClaws} onTap={onTap} />
      {claws && <Controller claws={claws} pressed={pressed} />}
      <RewardSparkles until={sparkUntil} />
      <mesh rotation-x={-Math.PI / 2} position={[0, -1.75, 0]} receiveShadow>
        <circleGeometry args={[9, 64]} />
        <meshStandardMaterial color="#10131b" roughness={0.9} />
      </mesh>
      <gridHelper args={[18, 36, '#1c2130', '#161a26']} position={[0, -1.745, 0]} />
      <OrbitControls target={[0, -0.7, 0]} enablePan={false} minDistance={2} maxDistance={10} maxPolarAngle={Math.PI / 2 - 0.05} />
    </Canvas>
  )
}
