import { useEffect, useRef, useState } from 'react'
import type { VideoCue, VideoReference } from '@shared/types'
import { clamp, formatClock } from '../lib/format'
import { mediaUrl } from '../lib/media'
import { NEUTRAL_FRAME } from '../lib/cues'
import {
  cornersToSurface,
  defaultCorners,
  fitRect,
  quadMesh,
  quadTransform,
  surfacePointToCorner
} from '../lib/geometry'

interface DragState {
  mode: 'pan' | 'corner'
  index: number
  pointerId: number
  startX: number
  startY: number
  offsetX: number
  offsetY: number
}

/** Imagen recordada, dibujada con el encuadre exacto en el que se guardó. */
function ReferenceGhost({
  reference,
  media,
  stage
}: {
  reference: VideoReference
  media: { w: number; h: number }
  stage: { w: number; h: number }
}): JSX.Element | null {
  const rect = fitRect(media.w, media.h, stage.w, stage.h, reference.fit)
  if (rect.w <= 0 || rect.h <= 0) return null
  return (
    <div
      className="preview-ghost"
      style={{
        left: rect.x,
        top: rect.y,
        width: rect.w,
        height: rect.h,
        transform: `translate(${reference.offsetX}%, ${reference.offsetY}%) scale(${
          reference.scale || 1
        }) rotate(${reference.rotation ?? 0}deg)`
      }}
    >
      <div
        className="preview-warp"
        style={{ transform: quadTransform(rect.w, rect.h, reference.corners) }}
      >
        <img src={reference.url} alt="" className="preview-media" draggable={false} />
      </div>
    </div>
  )
}

interface FramePreset {
  id: string
  label: string
  patch: (context: { stage: { w: number; h: number }; box: { w: number; h: number } }) => Partial<VideoCue>
}

/**
 * Plantillas de encuadre pensadas para contenido vertical de móvil (9:16) en
 * una pantalla horizontal: evitan tener que mapear a mano los casos habituales.
 */
const PRESETS: FramePreset[] = [
  {
    id: 'fit',
    label: 'Vertical completo (bandas)',
    patch: () => ({ fit: 'contain', scale: 1, offsetX: 0, offsetY: 0, rotation: 0 })
  },
  {
    id: 'fill',
    label: 'Llenar pantalla (recorta)',
    patch: () => ({ fit: 'cover', scale: 1, offsetX: 0, offsetY: 0, rotation: 0 })
  },
  {
    id: 'zoom',
    label: 'Zoom 125 % centrado',
    patch: () => ({ fit: 'contain', scale: 1.25, offsetX: 0, offsetY: 0, rotation: 0 })
  },
  {
    id: 'rotate',
    label: 'Girar 90° y llenar',
    // Con «contain» el alto del medio coincide con el del escenario, así que
    // girar 90° y escalar por el aspecto de la pantalla lo llena a lo ancho.
    patch: ({ stage }) => ({
      fit: 'contain',
      rotation: 90,
      offsetX: 0,
      offsetY: 0,
      scale:
        stage.w > 0 && stage.h > 0
          ? Math.min(4, Math.max(0.1, Math.round((stage.w / stage.h) * 100) / 100))
          : 1.78
    })
  },
  {
    id: 'left',
    label: 'Mitad izquierda (dos vídeos)',
    patch: ({ stage, box }) => ({
      fit: 'contain',
      scale: 0.5,
      offsetX: box.w > 0 ? -Math.round((stage.w / 4 / box.w) * 100) : -75,
      offsetY: 0,
      rotation: 0
    })
  },
  {
    id: 'right',
    label: 'Mitad derecha (dos vídeos)',
    patch: ({ stage, box }) => ({
      fit: 'contain',
      scale: 0.5,
      offsetX: box.w > 0 ? Math.round((stage.w / 4 / box.w) * 100) : 75,
      offsetY: 0,
      rotation: 0
    })
  },
  {
    id: 'center',
    label: 'Restablecer encuadre',
    patch: () => ({ ...NEUTRAL_FRAME })
  }
]

/**
 * Vista previa del encuadre: usa la misma geometría que la ventana de salida.
 * Arrastra para desplazar, rueda para zoom y, en modo mapeo, arrastra las
 * esquinas para deformar la superficie.
 */
export default function CuePreview({
  cue,
  outputLabel,
  stageAspect,
  onChange
}: {
  cue: VideoCue
  outputLabel: string
  stageAspect: number
  onChange: (patch: Partial<VideoCue>) => void
}): JSX.Element {
  const stageRef = useRef<HTMLDivElement | null>(null)
  const mediaElement = useRef<HTMLVideoElement | HTMLImageElement | null>(null)
  const [stage, setStage] = useState({ w: 0, h: 0 })
  const [media, setMedia] = useState({ w: 16, h: 9 })
  const [mapping, setMapping] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [notice, setNotice] = useState('')
  const drag = useRef<DragState | null>(null)

  const url = cue.filePath ? mediaUrl(cue.filePath) : ''
  const isImage = cue.mediaKind === 'image'
  const isCamera = cue.sourceKind === 'camera'
  const corners = cue.corners ?? defaultCorners()
  const scale = cue.scale > 0 ? cue.scale : 1
  const geometry = {
    scale,
    offsetX: cue.offsetX ?? 0,
    offsetY: cue.offsetY ?? 0,
    rotation: cue.rotation ?? 0
  }
  const box = fitRect(media.w, media.h, stage.w, stage.h, cue.fit)
  const surfaceCorners = cornersToSurface(corners, box, geometry)
  const scalePercent = Math.round(scale * 100)

  const zoomBy = (factor: number): void => {
    onChange({ scale: Math.round(clamp(scale * factor, 0.1, 4) * 100) / 100 })
  }

  useEffect(() => {
    setPlaying(false)
    setTime(0)
    setNotice('')
  }, [cue.filePath, cue.id])

  // El escenario se ajusta al ancho del panel y a un alto máximo: un 9:16 no
  // empuja los controles fuera de la vista y conserva siempre su proporción.
  useEffect(() => {
    const element = stageRef.current
    const container = element?.parentElement
    if (!element || !container) return
    const aspect = stageAspect > 0 ? stageAspect : 16 / 9
    const measure = (): void => {
      const available = container.getBoundingClientRect().width
      if (available <= 0) return
      const cap = Math.max(150, Math.min(window.innerHeight * 0.42, 380))
      const height = Math.min(available / aspect, cap)
      const width = height * aspect
      setStage((prev) =>
        Math.abs(prev.w - width) < 0.5 && Math.abs(prev.h - height) < 0.5
          ? prev
          : { w: Math.round(width), h: Math.round(height) }
      )
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(container)
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [stageAspect])

  const wheelState = useRef({ scale, onChange, offsetX: geometry.offsetX, offsetY: geometry.offsetY, box })
  wheelState.current = { scale, onChange, offsetX: geometry.offsetX, offsetY: geometry.offsetY, box }

  // La rueda hace zoom sin desplazar la página y mantiene fijo el punto bajo el
  // cursor, para no tener que recolocar la imagen después de cada zoom.
  useEffect(() => {
    const element = stageRef.current
    if (!element) return
    const onWheel = (event: WheelEvent): void => {
      if (!event.deltaY) return
      event.preventDefault()
      const state = wheelState.current
      const next = Math.round(clamp(state.scale * Math.exp(-event.deltaY * 0.0015), 0.1, 4) * 100) / 100
      if (next === state.scale) return
      if (state.box.w <= 0 || state.box.h <= 0) {
        state.onChange({ scale: next })
        return
      }
      const rect = element.getBoundingClientRect()
      const factor = next / state.scale
      const centerX = state.box.x + state.box.w / 2 + (state.offsetX / 100) * state.box.w
      const centerY = state.box.y + state.box.h / 2 + (state.offsetY / 100) * state.box.h
      const keepX = ((1 - factor) * (event.clientX - rect.left - centerX)) / state.box.w
      const keepY = ((1 - factor) * (event.clientY - rect.top - centerY)) / state.box.h
      state.onChange({
        scale: next,
        offsetX: Math.round(clamp(state.offsetX + keepX * 100, -300, 300) * 10) / 10,
        offsetY: Math.round(clamp(state.offsetY + keepY * 100, -300, 300) * 10) / 10
      })
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [])

  const startPan = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (!url || event.button !== 0 || box.w <= 0) return
    const element = stageRef.current
    if (!element) return
    element.setPointerCapture(event.pointerId)
    drag.current = {
      mode: 'pan',
      index: -1,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      offsetX: cue.offsetX ?? 0,
      offsetY: cue.offsetY ?? 0
    }
    setDragging(true)
  }

  const startCorner = (event: React.PointerEvent<SVGCircleElement>, index: number): void => {
    event.stopPropagation()
    const element = stageRef.current
    if (!element || box.w <= 0) return
    element.setPointerCapture(event.pointerId)
    drag.current = {
      mode: 'corner',
      index,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      offsetX: cue.offsetX ?? 0,
      offsetY: cue.offsetY ?? 0
    }
    setDragging(true)
  }

  const clearDrag = (): void => {
    drag.current = null
    setDragging(false)
  }

  const moveDrag = (event: React.PointerEvent<HTMLDivElement>): void => {
    const current = drag.current
    if (!current || current.pointerId !== event.pointerId || box.w <= 0) return
    // Si se perdió el pointerup (se soltó fuera de la ventana), no seguir moviendo.
    if (event.pointerType === 'mouse' && event.buttons === 0) {
      clearDrag()
      return
    }
    if (current.mode === 'pan') {
      const dx = event.clientX - current.startX
      const dy = event.clientY - current.startY
      onChange({
        offsetX: clamp(Math.round((current.offsetX + (dx / box.w) * 100) * 10) / 10, -300, 300),
        offsetY: clamp(Math.round((current.offsetY + (dy / box.h) * 100) * 10) / 10, -300, 300)
      })
      return
    }
    const element = stageRef.current
    if (!element) return
    const rect = element.getBoundingClientRect()
    const point = surfacePointToCorner(
      { x: event.clientX - rect.left, y: event.clientY - rect.top },
      box,
      geometry
    )
    onChange({
      corners: corners.map((corner, index) =>
        index === current.index
          ? { x: clamp(point.x, -1, 2), y: clamp(point.y, -1, 2) }
          : corner
      )
    })
  }

  const endDrag = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (drag.current?.pointerId !== event.pointerId) return
    const element = stageRef.current
    if (element?.hasPointerCapture(event.pointerId)) element.releasePointerCapture(event.pointerId)
    clearDrag()
  }

  const assignMedia = (element: HTMLVideoElement | HTMLImageElement | null): void => {
    mediaElement.current = element
  }

  const readMediaSize = (width: number, height: number): void => {
    if (width > 0 && height > 0) setMedia({ w: width, h: height })
  }

  const togglePlay = (): void => {
    const element = mediaElement.current
    if (!(element instanceof HTMLVideoElement)) return
    if (element.paused) void element.play().catch(() => undefined)
    else element.pause()
  }

  /** Guarda la imagen actual con su encuadre para poder comparar el mapeo. */
  const rememberImage = (): void => {
    const element = mediaElement.current
    if (!element || media.w <= 0) return
    const width = 480
    const height = Math.max(1, Math.round((width * media.h) / media.w))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) return
    try {
      context.drawImage(element, 0, 0, width, height)
      const referenceUrl = canvas.toDataURL('image/jpeg', 0.62)
      onChange({
        reference: {
          url: referenceUrl,
          corners: corners.map((corner) => ({ ...corner })),
          fit: cue.fit,
          scale,
          offsetX: geometry.offsetX,
          offsetY: geometry.offsetY,
          rotation: geometry.rotation
        }
      })
      setMapping(true)
      setNotice('Imagen recordada: se muestra de fondo mientras ajustas el mapeo.')
    } catch {
      setNotice('No se pudo leer la imagen para recordarla.')
    }
  }

  return (
    <section className="insp-section">
      <h3>Previsualización</h3>
      <div className="cue-preview">
        <div
          ref={stageRef}
          className={`preview-stage ${url ? 'interactive' : ''} ${mapping ? 'mapping' : ''} ${
            dragging ? 'dragging' : ''
          }`}
          style={{
            width: stage.w > 0 ? stage.w : undefined,
            height: stage.h > 0 ? stage.h : undefined,
            aspectRatio: String(stageAspect > 0 ? stageAspect : 16 / 9)
          }}
          onPointerDown={startPan}
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onLostPointerCapture={clearDrag}
        >
          {!url && (
            <span className="preview-empty">
              {isCamera ? 'Cámara en directo: se ve en la ventana de salida' : 'Sin archivo asignado'}
            </span>
          )}
          {url && box.w > 0 && (
            <div
              className="preview-box"
              style={{
                left: box.x,
                top: box.y,
                width: box.w,
                height: box.h,
                transform: `translate(${geometry.offsetX}%, ${geometry.offsetY}%) scale(${scale}) rotate(${geometry.rotation}deg)`
              }}
            >
              <div
                className="preview-warp"
                style={{ transform: quadTransform(box.w, box.h, corners) }}
              >
                {isImage ? (
                  <img
                    ref={assignMedia}
                    className="preview-media"
                    src={url}
                    alt=""
                    draggable={false}
                    crossOrigin="anonymous"
                    onLoad={(event) =>
                      readMediaSize(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)
                    }
                  />
                ) : (
                  <video
                    ref={assignMedia}
                    className="preview-media"
                    src={url}
                    muted
                    loop={cue.loop}
                    playsInline
                    preload="metadata"
                    crossOrigin="anonymous"
                    onLoadedMetadata={(event) => {
                      const video = event.currentTarget
                      readMediaSize(video.videoWidth, video.videoHeight)
                      video.currentTime = Math.max(0, cue.startTime ?? 0)
                    }}
                    onPlay={() => setPlaying(true)}
                    onPause={() => setPlaying(false)}
                    onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
                  />
                )}
              </div>
            </div>
          )}

          {url && mapping && cue.reference && (
            <ReferenceGhost reference={cue.reference} media={media} stage={stage} />
          )}

          {url && mapping && box.w > 0 && (
            <svg
              className="map-overlay"
              viewBox={`0 0 ${stage.w} ${stage.h}`}
              preserveAspectRatio="none"
            >
              <polygon
                className="map-quad"
                points={surfaceCorners.map((point) => `${point.x},${point.y}`).join(' ')}
              />
              {quadMesh(surfaceCorners).map(([from, to], index) => (
                <line
                  key={index}
                  className="map-line"
                  x1={from.x}
                  y1={from.y}
                  x2={to.x}
                  y2={to.y}
                />
              ))}
              {surfaceCorners.map((point, index) => (
                <circle
                  key={index}
                  className="map-handle"
                  cx={point.x}
                  cy={point.y}
                  r={8}
                  onPointerDown={(event) => startCorner(event, index)}
                />
              ))}
            </svg>
          )}

          <div className="preview-frame" aria-hidden>
            <span className="preview-frame-label">{outputLabel}</span>
          </div>
        </div>

        <div className="preview-bar">
          {url && !isImage && (
            <button
              type="button"
              className="btn tiny"
              onClick={togglePlay}
              title={playing ? 'Pausar la previsualización' : 'Reproducir en silencio'}
            >
              {playing ? '❚❚' : '▶'}
            </button>
          )}
          <span className="mono preview-time">
            {isImage
              ? `imagen · ${formatClock(cue.duration > 0 ? cue.duration : 5)}`
              : url
                ? `${formatClock(time)} / ${formatClock(cue.mediaDuration)}`
                : '—'}
          </span>
          <div className="preview-zoom">
            <button
              type="button"
              className="btn tiny ghost"
              onClick={() => zoomBy(1 / 1.25)}
              disabled={!url}
              title="Alejar el zoom"
            >
              −
            </button>
            <button
              type="button"
              className={`btn tiny ghost mono ${scalePercent !== 100 ? 'on' : ''}`}
              onClick={() => onChange({ scale: 1 })}
              disabled={!url}
              title="Volver al 100 %"
            >
              {scalePercent}%
            </button>
            <button
              type="button"
              className="btn tiny ghost"
              onClick={() => zoomBy(1.25)}
              disabled={!url}
              title="Acercar el zoom"
            >
              +
            </button>
            <button
              type="button"
              className="btn tiny ghost"
              onClick={() => onChange({ offsetX: 0, offsetY: 0 })}
              disabled={!url}
              title="Centrar la imagen en la pantalla"
            >
              Centrar
            </button>
          </div>
        </div>

        <div className="preview-bar preview-tools">
          <select
            className="input select preset-select"
            value=""
            aria-label="Plantilla de encuadre"
            title="Plantillas para contenido vertical de móvil"
            onChange={(event) => {
              const preset = PRESETS.find((item) => item.id === event.target.value)
              if (preset) onChange(preset.patch({ stage, box }))
            }}
          >
            <option value="">Plantilla de encuadre…</option>
            {PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={`btn tiny ${mapping ? 'on' : ''}`}
            onClick={() => setMapping((value) => !value)}
            title="Mostrar las esquinas del mapeo sobre la vista previa"
          >
            Mapear
          </button>
          <button
            type="button"
            className="btn tiny ghost"
            onClick={rememberImage}
            disabled={!url}
            title="Guarda esta imagen con su encuadre como referencia"
          >
            Recordar imagen
          </button>
          {cue.reference && (
            <button
              type="button"
              className="btn tiny ghost"
              onClick={() => onChange({ reference: undefined })}
              title="Olvidar la imagen recordada"
            >
              Olvidar
            </button>
          )}
          <button
            type="button"
            className="btn tiny ghost"
            onClick={() => onChange({ corners: defaultCorners() })}
            title="Volver al rectángulo sin deformar"
          >
            Restablecer mapeo
          </button>
        </div>
      </div>

      <div className="field-hint">
        Mismo encuadre que la salida. Usa la plantilla para el caso habitual (vertical de móvil:
        bandas, llenar, girar…) y ajusta con la rueda, los botones −/+ o escribiendo un valor
        exacto en los campos de la derecha. Con «Mapear», arrastra las esquinas para deformar la
        superficie.
      </div>
      {notice && <div className="field-hint">{notice}</div>}
    </section>
  )
}
