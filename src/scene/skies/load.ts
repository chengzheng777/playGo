// Vendored from Keyboard Skies (https://github.com/kevintngo/keyboard-skies), MIT-licensed source.
// Only the module boundary was changed (imports, canvas/ART injection); rendering logic is untouched.
// @ts-nocheck

/** 资源清单由 /skies/art.json 提供，load() 之后这里就是解压好的二进制 */
export const ART = {}

export const mobile =
  matchMedia("(pointer:coarse)").matches || navigator.maxTouchPoints > 1 || innerWidth < 620

async function binary(source) {
  if (!ART.web) return Uint8Array.from(atob(source), (c) => c.charCodeAt(0))
  const result = await fetch(source)
  if (!result.ok) throw Error("Download failed for " + source)
  if (!globalThis.DecompressionStream) throw Error("This browser cannot decompress scene data")
  const unzipped = result.body.pipeThrough(new DecompressionStream("gzip"))
  const buffer = await new Response(unzipped).arrayBuffer()
  return new Uint8Array(buffer)
}

export async function load(input) {
  Object.assign(ART, input)
  const pack = mobile && ART.web ? ART.mobile : ART
  const [mesh, pcm] = await Promise.all([binary(pack.mesh), binary(ART.pcm)])
  ART.mesh = mesh
  ART.pcm = pcm
  ART.maps = pack.maps
  return ART
}
