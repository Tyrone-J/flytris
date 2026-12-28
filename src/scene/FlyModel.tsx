// Mosca 3D de flybody (TuragaLab, Apache-2.0) reconstruida desde su MJCF.
// Cada <body> es un THREE.Group con su pos/quat; cada <geom mesh> coloca el .obj crudo
// (escala 0.1) en el frame del cuerpo. MuJoCo es z-arriba, x-adelante, y-izquierda.

import { useEffect, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'
import { fetchAsset } from '../fetchAsset'
import type { Action } from '../tetris/engine'
import { ACTION_INFO } from '../ui/actions'

export const FLY_SCALE = 10
export type ClawPositions = Record<string, THREE.Vector3>

const LEGS = ['T1_left', 'T1_right', 'T2_left', 'T2_right', 'T3_left', 'T3_right']
const TAP_MS = 260
const WING_FOLD = 1.05 // alas plegadas sobre el abdomen en reposo
const HEAD_SCALE = 1.18 // cabeza algo más grande: proporción "cute"
const HOP_MS = 450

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
      // Cutícula cálida y algo aterciopelada, como un peluche brillante.
      return new THREE.MeshPhysicalMaterial({ ...common, color: new THREE.Color('#a86a2e'), roughness: 0.5, metalness: 0.02, clearcoat: 0.8, clearcoatRoughness: 0.3, sheen: 0.7, sheenRoughness: 0.6, sheenColor: new THREE.Color('#ffc890') })
    case 'lower':
      return new THREE.MeshPhysicalMaterial({ ...common, color: new THREE.Color('#e6c391'), roughness: 0.55, clearcoat: 0.5, sheen: 0.4, sheenColor: new THREE.Color('#fff0d0') })
    case 'red':
      // Ojos grandes y brillantes, con un punto de luz.
      return new THREE.MeshPhysicalMaterial({ ...common, color: new THREE.Color('#e8261c'), roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.05, emissive: new THREE.Color('#5a0800'), emissiveIntensity: 0.7 })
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
  const text = await (await fetchAsset('fly/fruitfly.xml')).text()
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
  let eyeHolder = null as THREE.Object3D | null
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
      if (geomName === 'head_red') eyeHolder = holder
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
  bodies.get('head')?.scale.setScalar(HEAD_SCALE)
  root.updateMatrixWorld(true)

  // Brillos en los ojos: se calcula el centro y el radio de cada ojo a partir de los vértices de la malla
  // (separados por lado). Un ancla en la cabeza sigue cada ojo; los puntitos blancos se recolocan en cada
  // fotograma sobre la cara del ojo que mira a la cámara, como un reflejo de verdad.
  const head = bodies.get('head')
  const eyeObj: THREE.Object3D | null = eyeHolder
  const glints = new THREE.Group()
  const eyeAnchors: { anchor: THREE.Object3D; radius: number; big: THREE.Mesh; small: THREE.Mesh }[] = []
  const eyeMeshes = new Set<THREE.Object3D>()
  if (head && eyeObj) {
    eyeObj.traverse((o: THREE.Object3D) => { if (o instanceof THREE.Mesh) eyeMeshes.add(o) })
    const headCenter = new THREE.Box3().setFromObject(head).getCenter(new THREE.Vector3())
    const eyes = [-1, 1].map(() => ({ sum: new THREE.Vector3(), n: 0, min: new THREE.Vector3(Infinity, Infinity, Infinity), max: new THREE.Vector3(-Infinity, -Infinity, -Infinity) }))
    const v = new THREE.Vector3()
    eyeObj.traverse((o: THREE.Object3D) => {
      if (!(o instanceof THREE.Mesh)) return
      const pos = o.geometry.getAttribute('position')
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld)
        const e = eyes[v.z < headCenter.z ? 0 : 1] // lateral = eje z del mundo
        e.sum.add(v); e.n++; e.min.min(v); e.max.max(v)
      }
    })
    const glintMat = new THREE.MeshBasicMaterial({ color: '#ffffff' })
    for (const e of eyes) {
      if (e.n === 0) continue
      const c = e.sum.clone().divideScalar(e.n)
      const size = e.max.clone().sub(e.min)
      const radius = Math.max(size.x, size.y, size.z) / 2
      const anchor = new THREE.Object3D()
      anchor.position.copy(head.worldToLocal(c.clone()))
      head.add(anchor)
      const big = new THREE.Mesh(new THREE.SphereGeometry(radius * 0.22, 12, 12), glintMat)
      const small = new THREE.Mesh(new THREE.SphereGeometry(radius * 0.1, 10, 10), glintMat)
      glints.add(big, small)
      eyeAnchors.push({ anchor, radius, big, small })
    }
  }

  const clawPositions: ClawPositions = {}
  for (const [leg, holder] of claws) clawPositions[leg] = new THREE.Box3().setFromObject(holder).getCenter(new THREE.Vector3())
  return { root, bodies, clawPositions, glints, eyeAnchors, eyeMeshes }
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
  const hopT0 = useRef(-1e9)
  const tmp = useRef(new THREE.Quaternion())
  const tmp2 = useRef(new THREE.Quaternion())
  const axis = useRef({ x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) })

  useEffect(() => {
    let alive = true
    buildFly().then((f) => {
      if (!alive) return
      for (const [name, g] of f.bodies) baseQuats.current.set(name, g.quaternion.clone())
      setFly(f)
      onReady(f.clawPositions)
    }).catch((e) => console.error(e))
    return () => { alive = false }
  }, [onReady])

  useEffect(() => {
    if (action && ACTION_INFO[action].leg) tap.current = { action, t0: performance.now(), down: false }
  }, [action, pressSeq])

  // Aleteo de alegría al limpiar una línea: corto (0,6 s) y sin alargarse aunque lleguen más premios.
  useEffect(() => {
    if (cleared > 0) {
      buzzUntil.current = Math.max(buzzUntil.current, performance.now() + 600)
      hopT0.current = performance.now()
    }
  }, [cleared, pressSeq])

  const glintTmp = useRef({ p: new THREE.Vector3(), q: new THREE.Vector3(), dir: new THREE.Vector3(), right: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0), ray: new THREE.Raycaster() })

  useFrame(({ camera }) => {
    if (!fly) return
    const now = performance.now()

    // Reflejos en los ojos: un rayo desde la cámara al centro del ojo; el brillo va donde el rayo toca el
    // ojo. Si lo primero que toca es otra cosa (la cabeza tapa ese ojo), el brillo se oculta.
    const gt = glintTmp.current
    const place = (mesh: THREE.Mesh, target: THREE.Vector3) => {
      gt.dir.copy(target).sub(camera.position).normalize()
      gt.ray.set(camera.position, gt.dir)
      const hit = gt.ray.intersectObject(fly.root, true)[0]
      const ok = !!hit && fly.eyeMeshes.has(hit.object)
      mesh.visible = ok
      if (ok) mesh.position.copy(hit.point).addScaledVector(gt.dir, -0.012)
    }
    for (const e of fly.eyeAnchors) {
      e.anchor.getWorldPosition(gt.p)
      gt.dir.copy(camera.position).sub(gt.p).normalize()
      gt.right.crossVectors(gt.dir, gt.up).normalize()
      place(e.big, gt.q.copy(gt.p).addScaledVector(gt.up, e.radius * 0.22).addScaledVector(gt.right, -e.radius * 0.18))
      place(e.small, gt.q.copy(gt.p).addScaledVector(gt.up, -e.radius * 0.22).addScaledVector(gt.right, e.radius * 0.22))
    }
    const set = (name: string, ax: THREE.Vector3, angle: number, ax2?: THREE.Vector3, angle2 = 0) => {
      const g = fly.bodies.get(name), base = baseQuats.current.get(name)
      if (!g || !base) return
      tmp.current.setFromAxisAngle(ax, angle)
      if (ax2) tmp.current.multiply(tmp2.current.setFromAxisAngle(ax2, angle2))
      g.quaternion.copy(tmp.current.multiply(base))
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

    // Respiración del abdomen (y meneo de alegría cuando aletea).
    const breath = Math.sin(now * 0.0025) * 0.03
    const wiggle = buzzing ? Math.sin(now * 0.03) * 0.12 : 0
    set('abdomen', axis.current.y, breath, axis.current.z, wiggle)

    // Antenas vivas: se mueven más y se yerguen al recibir premio.
    const antenna = Math.sin(now * 0.004) * 0.1 + Math.sin(now * 0.011) * 0.04 + (buzzing ? 0.25 : 0)
    set('antenna_left', axis.current.x, antenna)
    set('antenna_right', axis.current.x, -antenna)

    // Cabeza: mira al tablero y de vez en cuando la ladea con curiosidad.
    const yaw = Math.sin(now * 0.0013) * 0.12
    const tiltPhase = (now % 7000) / 7000
    const tilt = tiltPhase < 0.25 ? Math.sin(tiltPhase * 4 * Math.PI) * 0.18 : 0
    set('head', axis.current.z, yaw, axis.current.x, tilt)

    // Saltito de alegría al limpiar una línea.
    const hop = (now - hopT0.current) / HOP_MS
    fly.root.position.y = hop < 1 ? Math.sin(hop * Math.PI) * 0.22 : 0
  })

  return fly ? (
    <>
      <primitive object={fly.root} />
      <primitive object={fly.glints} />
    </>
  ) : null
}
