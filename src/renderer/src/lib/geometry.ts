import type { FitMode, MapPoint } from '@shared/types'
import { clamp } from './format'

/**
 * Geometría común de la salida y la previsualización:
 * rectángulo del medio dentro de la superficie, transformación de capa y
 * mapeo por esquinas (homografía) para deformar la superficie.
 */

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface FrameGeometry {
  scale: number
  offsetX: number
  offsetY: number
  rotation: number
}

/** Esquinas por defecto: el propio rectángulo del medio (sin deformar). */
const DEFAULT_CORNERS: MapPoint[] = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 }
]

export function defaultCorners(): MapPoint[] {
  return DEFAULT_CORNERS.map((point) => ({ ...point }))
}

/** Limpia esquinas guardadas: 4 puntos finitos, orden TL, TR, BR, BL. */
export function normalizeCorners(value: unknown): MapPoint[] {
  if (!Array.isArray(value) || value.length !== 4) return defaultCorners()
  const points: MapPoint[] = []
  for (const item of value) {
    const x = Number((item as MapPoint)?.x)
    const y = Number((item as MapPoint)?.y)
    if (!Number.isFinite(x) || !Number.isFinite(y)) return defaultCorners()
    points.push({ x: clamp(x, -2, 3), y: clamp(y, -2, 3) })
  }
  return points
}

export function isDefaultCorners(corners: MapPoint[]): boolean {
  return corners.every(
    (point, index) =>
      Math.abs(point.x - DEFAULT_CORNERS[index].x) < 0.0001 &&
      Math.abs(point.y - DEFAULT_CORNERS[index].y) < 0.0001
  )
}

/** Rectángulo que ocupa el medio dentro de la superficie según el ajuste. */
export function fitRect(
  mediaW: number,
  mediaH: number,
  stageW: number,
  stageH: number,
  fit: FitMode
): Rect {
  const safeMediaW = mediaW > 0 ? mediaW : 16
  const safeMediaH = mediaH > 0 ? mediaH : 9
  if (stageW <= 0 || stageH <= 0) return { x: 0, y: 0, w: 0, h: 0 }
  if (fit === 'stretch') return { x: 0, y: 0, w: stageW, h: stageH }

  let w = safeMediaW
  let h = safeMediaH
  if (fit === 'contain' || fit === 'cover') {
    const factor =
      fit === 'contain'
        ? Math.min(stageW / safeMediaW, stageH / safeMediaH)
        : Math.max(stageW / safeMediaW, stageH / safeMediaH)
    w = safeMediaW * factor
    h = safeMediaH * factor
  }
  return { x: (stageW - w) / 2, y: (stageH - h) / 2, w, h }
}

/** Punto local (px) transformado por escala, desplazamiento y rotación de la capa. */
export function layerPoint(point: MapPoint, rect: Rect, geometry: FrameGeometry): MapPoint {
  const scale = geometry.scale > 0 ? geometry.scale : 1
  const radians = ((geometry.rotation ?? 0) * Math.PI) / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  const centerX = rect.x + rect.w / 2
  const centerY = rect.y + rect.h / 2
  const dx = point.x - centerX
  const dy = point.y - centerY
  return {
    x:
      centerX +
      ((geometry.offsetX ?? 0) / 100) * rect.w +
      scale * (dx * cos - dy * sin),
    y:
      centerY +
      ((geometry.offsetY ?? 0) / 100) * rect.h +
      scale * (dx * sin + dy * cos)
  }
}

/** Inverso de layerPoint: de coordenadas de superficie a coordenadas del medio. */
export function surfacePointToCorner(
  point: MapPoint,
  rect: Rect,
  geometry: FrameGeometry
): MapPoint {
  if (rect.w <= 0 || rect.h <= 0) return { x: 0, y: 0 }
  const scale = geometry.scale > 0 ? geometry.scale : 1
  const radians = ((geometry.rotation ?? 0) * Math.PI) / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  const centerX = rect.x + rect.w / 2
  const centerY = rect.y + rect.h / 2
  const vx = point.x - centerX - ((geometry.offsetX ?? 0) / 100) * rect.w
  const vy = point.y - centerY - ((geometry.offsetY ?? 0) / 100) * rect.h
  const localX = (vx * cos + vy * sin) / scale
  const localY = (-vx * sin + vy * cos) / scale
  return {
    x: (centerX + localX - rect.x) / rect.w,
    y: (centerY + localY - rect.y) / rect.h
  }
}

/** Posición de las 4 esquinas del mapeo en coordenadas de la superficie. */
export function cornersToSurface(
  corners: MapPoint[],
  rect: Rect,
  geometry: FrameGeometry
): MapPoint[] {
  return corners.map((corner) =>
    layerPoint({ x: rect.x + corner.x * rect.w, y: rect.y + corner.y * rect.h }, rect, geometry)
  )
}

// ------------------------------------------------------------- homografía

function adjugate(m: number[]): number[] {
  return [
    m[4] * m[8] - m[5] * m[7],
    m[2] * m[7] - m[1] * m[8],
    m[1] * m[5] - m[2] * m[4],
    m[5] * m[6] - m[3] * m[8],
    m[0] * m[8] - m[2] * m[6],
    m[2] * m[3] - m[0] * m[5],
    m[3] * m[7] - m[4] * m[6],
    m[1] * m[6] - m[0] * m[7],
    m[0] * m[4] - m[1] * m[3]
  ]
}

function multiplyMatrices(a: number[], b: number[]): number[] {
  const result = new Array<number>(9).fill(0)
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      let sum = 0
      for (let k = 0; k < 3; k += 1) sum += a[row * 3 + k] * b[k * 3 + col]
      result[row * 3 + col] = sum
    }
  }
  return result
}

function multiplyMatrixVector(m: number[], v: number[]): number[] {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2]
  ]
}

function basisToPoints(a: MapPoint, b: MapPoint, c: MapPoint, d: MapPoint): number[] {
  const m = [a.x, b.x, c.x, a.y, b.y, c.y, 1, 1, 1]
  const v = multiplyMatrixVector(adjugate(m), [d.x, d.y, 1])
  return multiplyMatrices(m, [v[0], 0, 0, 0, v[1], 0, 0, 0, v[2]])
}

function projection(source: MapPoint[], target: MapPoint[]): number[] {
  // Orden TL, TR, BL, BR para basisToPoints.
  const s = basisToPoints(source[0], source[1], source[3], source[2])
  const t = basisToPoints(target[0], target[1], target[3], target[2])
  return multiplyMatrices(t, adjugate(s))
}

/**
 * matrix3d que lleva el rectángulo del medio a sus cuatro esquinas.
 * Usar con `transform-origin: 0 0`.
 */
export function quadTransform(width: number, height: number, corners: MapPoint[]): string {
  if (width <= 0 || height <= 0) return 'none'
  const source: MapPoint[] = [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height }
  ]
  const target = corners.map((corner) => ({ x: corner.x * width, y: corner.y * height }))
  const m = projection(source, target)
  const divisor = m[8] || 1
  return `matrix3d(${m[0] / divisor},${m[3] / divisor},0,${m[6] / divisor},${m[1] / divisor},${
    m[4] / divisor
  },0,${m[7] / divisor},0,0,1,0,${m[2] / divisor},${m[5] / divisor},0,${m[8] / divisor})`
}

/** Líneas de malla dentro del cuadrilátero, para comprobar el mapping. */
export function quadMesh(points: MapPoint[], steps = 4): Array<[MapPoint, MapPoint]> {
  const [topLeft, topRight, bottomRight, bottomLeft] = points
  const mix = (a: MapPoint, b: MapPoint, t: number): MapPoint => ({
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t
  })
  const segments: Array<[MapPoint, MapPoint]> = []
  for (let index = 1; index < steps; index += 1) {
    const t = index / steps
    segments.push([mix(topLeft, topRight, t), mix(bottomLeft, bottomRight, t)])
    segments.push([mix(topLeft, bottomLeft, t), mix(topRight, bottomRight, t)])
  }
  return segments
}
