// Mosca 3D de flybody (TuragaLab, Apache-2.0) reconstruida desde su MJCF.
// Cada <body> es un THREE.Group con su pos/quat; cada <geom mesh> coloca el .obj crudo
// (escala 0.1) en el frame del cuerpo. MuJoCo es z-arriba, x-adelante, y-izquierda.

import { useEffect, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'
import type { Action } from '../tetris/engine'
import { ACTION_INFO } from '../ui/actions'

export const FLY_SCALE = 10
export type ClawPositions = Record<string, THREE.Vector3>

const LEGS = ['T1_left', 'T1_right', 'T2_left', 'T2_right', 'T3_left', 'T3_right']
const TAP_MS = 260
const WING_FOLD = 1.05 // alas plegadas sobre el abdomen en reposo

function applyPose(obj: THREE.Object3D, el: Element) {
  const pos = el.getAttribute('pos')
  if (pos) obj.position.fromArray(pos.split(/\s+/).map(Number))
  const q = el.getAttribute('quat')
  if (q) {
    const [w, x, y, z] = q.split(/\s+/).map(Number)
    obj.quaternion.set(x, y, z, w).normalize()
  }
}

/** Materiales con más carácter que los planos del MJCF: cutícula brillante, ojos facetados, alas iridiscentes. */
function makeMaterial(name: string, rgba: number[], shininess: number): THREE.Material {
  const [r, g, b, a] = rgba
  const common = { side: THREE.DoubleSide as THREE.Side }
  switch (name) {
    case 'body':
      return new THREE.MeshPhysicalMaterial({ ...common, color: new THREE.Color(0.55, 0.3, 0.12), roughness: 0.55, metalness: 0.05, clearcoat: 0.7, clearcoatRoughness: 0.35, sheen: 0.4, sheenColor: new THREE.Color('#ffb070') })
    case 'lower':
      return new THREE.MeshPhysicalMaterial({ ...common, color: new THREE.Color(0.72, 0.55, 0.32), roughness: 0.6, clearcoat: 0.4 })
    case 'red':
      return new THREE.MeshPhysicalMaterial({ ...common, color: new THREE.Color('#c41a0a'), roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.15, emissive: new THREE.Color('#3a0500'), emissiveIntensity: 0.6 })
    case 'membrane':
      return new THREE.MeshPhysicalMaterial({ ...common, color: new THREE.Color('#9fc8ff'), transparent: true, opacity: 0.32, roughness: 0.15, iridescence: 0.9, iridescenceIOR: 1.35, depthWrite: false })
    case 'black':
    case 'bristle-brown':
      return new THREE.MeshStandardMaterial({ ...common, color: new THREE.Color('#15100c'), roughness: 0.5 })
    default:
      return new THREE.MeshPhysicalMaterial({ ...common, color: new THREE.Color(r, g, b), opacity: a, transparent: a < 1, roughness: 1 - 0.6 * shininess, clearcoat: 0.3, depthWrite: a >= 1 })
  }
}

async function buildFly() {
  const base = import.meta.env.BASE_URL
  const text = await (await fetch(`${base}fly/fruitfly.xml`)).text()
  const doc = new DOMParser().parseFromString(text, 'application/xml')

  const materials = new Map<string, THREE.Material>()
  doc.querySelectorAll('asset > material').forEach((m) => {
    const rgba = (m.getAttribute('rgba') ?? '1 1 1 1').split(/\s+/).map(Number)
    materials.set(m.getAttribute('name')!, makeMaterial(m.getAttribute('name')!, rgba, Number(m.getAttribute('shininess') ?? 0.5)))
  })
  const meshFiles = new Map<string, string>()
  doc.querySelectorAll('asset > mesh').forEach((m) => meshFiles.set(m.getAttribute('name')!, m.getAttribute('file')!))

  const loader = new OBJLoader()
  const bodies = new Map<string, THREE.Group>()
  const claws = new Map<string, THREE.Object3D>()
  const tasks: Promise<void>[] = []

  const parseBody = (el: Element, parent: THREE.Object3D) => {
    const group = new THREE.Group()
    group.name = el.getAttribute('name') ?? ''
    applyPose(group, el)
    parent.add(group)
    bodies.set(group.name, group)
    for (const child of Array.from(el.children)) {
      if (child.tagName === 'body') parseBody(child, group)
      if (child.tagName !== 'geom' || !child.getAttribute('mesh')) continue
      const holder = new THREE.Group()
      applyPose(holder, child)
      holder.scale.setScalar(0.1)
      group.add(holder)
      const geomName = child.getAttribute('name') ?? ''
      if (geomName.startsWith('tarsal_claw_')) claws.set(geomName.replace('tarsal_claw_', ''), holder)
      const material = materials.get(child.getAttribute('material') ?? 'body') ?? materials.get('body')!
      const file = meshFiles.get(child.getAttribute('mesh')!)!
      tasks.push(
        loader.loadAsync(`${base}fly/${file}`).then((obj) => {
          obj.traverse((o) => {
            if (o instanceof THREE.Mesh) {
              o.material = material
              o.castShadow = !material.transparent
              o.geometry.computeVertexNormals()
            }
          })
          holder.add(obj)
        }),
      )
    }
  }

  const root = new THREE.Group()
  const mujoco = new THREE.Group()
  mujoco.rotation.x = -Math.PI / 2 // z-arriba → y-arriba
  root.add(mujoco)
  root.scale.setScalar(FLY_SCALE)
  doc.querySelectorAll('worldbody > body').forEach((b) => parseBody(b, mujoco))
  await Promise.all(tasks)
  root.updateMatrixWorld(true)

  const clawPositions: ClawPositions = {}
  for (const [leg, holder] of claws) clawPositions[leg] = new THREE.Box3().setFromObject(holder).getCenter(new THREE.Vector3())
  return { root, bodies, clawPositions }
}

interface Props {
  action: Action | null
  pressSeq: number
  cleared: number
  onReady: (claws: ClawPositions) => void
  onTap: (action: Action, down: boolean) => void
}

export function FlyModel({ action, pressSeq, cleared, onReady, onTap }: Props) {
  const [fly, setFly] = useState<Awaited<ReturnType<typeof buildFly>> | null>(null)
  const baseQuats = useRef(new Map<string, THREE.Quaternion>())
  const tap = useRef<{ action: Action; t0: number; down: boolean } | null>(null)
  const buzzUntil = useRef(0)
  const tmp = useRef(new THREE.Quaternion())
  const axis = useRef({ x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) })

  useEffect(() => {
    let alive = true
    buildFly().then((f) => {
      if (!alive) return
      for (const [name, g] of f.bodies) baseQuats.current.set(name, g.quaternion.clone())
      setFly(f)
      onReady(f.clawPositions)
    })
    return () => { alive = false }
  }, [onReady])

  useEffect(() => {
    if (action && ACTION_INFO[action].leg) tap.current = { action, t0: performance.now(), down: false }
  }, [action, pressSeq])

  // Aleteo de alegría al limpiar una línea: corto (0,6 s) y sin alargarse aunque lleguen más premios.
  useEffect(() => {
    if (cleared > 0) buzzUntil.current = Math.max(buzzUntil.current, performance.now() + 600)
  }, [cleared, pressSeq])

  useFrame(() => {
    if (!fly) return
    const now = performance.now()
    const set = (name: string, ax: THREE.Vector3, angle: number) => {
      const g = fly.bodies.get(name), base = baseQuats.current.get(name)
      if (!g || !base) return
      g.quaternion.copy(tmp.current.setFromAxisAngle(ax, angle).multiply(base))
    }

    for (const leg of LEGS) set(`coxa_${leg}`, axis.current.x, 0)
    const t = tap.current
    if (t) {
      const leg = ACTION_INFO[t.action].leg!
      const phase = (now - t.t0) / TAP_MS
      if (phase >= 1) {
        onTap(t.action, false)
        tap.current = null
      } else {
        // Levanta la pata hacia fuera y la baja con fuerza sobre el botón.
        const lift = Math.sin(phase * Math.PI) - (phase > 0.5 ? 0.12 * Math.sin((phase - 0.5) * 2 * Math.PI) : 0)
        const side = leg.endsWith('left') ? 1 : -1
        set(`coxa_${leg}`, axis.current.x, side * 0.45 * lift)
        const down = phase > 0.55
        if (down !== t.down) { t.down = down; onTap(t.action, down) }
      }
    }

    // Alas plegadas; al recibir premio las agita ("sensación buena").
    const buzzing = now < buzzUntil.current
    const flap = buzzing ? Math.sin(now * 0.12) * 0.4 : Math.sin(now * 0.002) * 0.02
    const fold = buzzing ? WING_FOLD * 0.35 : WING_FOLD
    set('wing_left', axis.current.z, fold + flap)
    set('wing_right', axis.current.z, -fold - flap)

    // Respiración del abdomen, antenas y cabeza mirando al tablero.
    const breath = Math.sin(now * 0.0025) * 0.03
    set('abdomen', axis.current.y, breath)
    const antenna = Math.sin(now * 0.004) * 0.08
    set('antenna_left', axis.current.x, antenna)
    set('antenna_right', axis.current.x, -antenna)
    set('head', axis.current.z, Math.sin(now * 0.0013) * 0.12)
  })

  return fly ? <primitive object={fly.root} /> : null
}
