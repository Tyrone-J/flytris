// Descarga de los archivos generados de public/ (conectoma, modelo 3D, pesos), que no van en el repositorio.

/**
 * Lanza un error claro si el archivo no existe. No basta con mirar `res.ok`: cuando falta un archivo, el servidor
 * de Vite responde 200 con el index.html de la app, y el fallo aparecía después como un error de JSON incomprensible.
 */
export async function fetchAsset(path: string, hint = 'Run "npm run data" first (see README).'): Promise<Response> {
  const res = await fetch(`${import.meta.env.BASE_URL}${path}`)
  if (!res.ok || res.headers.get('content-type')?.includes('text/html')) throw new Error(`Could not load ${path}. ${hint}`)
  return res
}
