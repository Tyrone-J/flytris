// Guarda lo aprendido por la mosca en IndexedDB (sobrevive a recargas de la página).
//   - 'weights' / 'latest': autoguardado de la mosca actual.
//   - 'flies': moscas guardadas con nombre, para no perder una bien entrenada al entrenar otra.

import type { ControlMode, SavedWeights } from './agent/protocol'

const DB = 'flytris'
const STORE = 'weights'
const FLIES = 'flies'
const KEY = 'latest'

export interface FlyRecord {
  name: string
  savedAt: number
  mode: ControlMode
  episodes: number
  weights: SavedWeights
}

export interface FlySummary {
  name: string
  savedAt: number
  mode: ControlMode
  episodes: number
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 2)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE)
      if (!db.objectStoreNames.contains(FLIES)) db.createObjectStore(FLIES, { keyPath: 'name' })
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode)
        const req = fn(t.objectStore(store))
        let result: T
        if (req) req.onsuccess = () => { result = req.result }
        t.oncomplete = () => { db.close(); resolve(result) }
        t.onerror = () => { db.close(); reject(t.error) }
      }),
  )
}

export const saveWeights = (w: SavedWeights) => tx<void>(STORE, 'readwrite', (s) => { s.put(w, KEY) })
export const loadWeights = () => tx<SavedWeights | undefined>(STORE, 'readonly', (s) => s.get(KEY))
export const clearWeights = () => tx<void>(STORE, 'readwrite', (s) => { s.delete(KEY) })

export const saveFly = (name: string, weights: SavedWeights) =>
  tx<void>(FLIES, 'readwrite', (s) => { s.put({ name, savedAt: Date.now(), mode: weights.mode, episodes: weights.episode, weights } satisfies FlyRecord) })
export const loadFly = (name: string) => tx<FlyRecord | undefined>(FLIES, 'readonly', (s) => s.get(name))
export const deleteFly = (name: string) => tx<void>(FLIES, 'readwrite', (s) => { s.delete(name) })
export async function listFlies(): Promise<FlySummary[]> {
  const all = await tx<FlyRecord[]>(FLIES, 'readonly', (s) => s.getAll())
  return all.map(({ name, savedAt, mode, episodes }) => ({ name, savedAt, mode, episodes })).sort((a, b) => b.savedAt - a.savedAt)
}
