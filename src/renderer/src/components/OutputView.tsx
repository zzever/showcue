import { useEffect, useRef, useState } from 'react'
import type { OutputPayload } from '@shared/types'
import { api } from '../lib/bridge'
import { clamp } from '../lib/format'
import {
  cornersToSurface,
  fitRect,
  normalizeCorners,
  quadMesh,
  quadTransform
} from '../lib/geometry'

interface Layer {
  /** cueId, usado por pause/resume/clear. */
  id: string
  /** Identifica esta ejecución concreta del cue (permite re-disparar el mismo cue). */
  token: number
  payload: OutputPayload
  visible: boolean
  fade: number
}

/** Cámara en directo: la ventana de salida abre el dispositivo y lo muestra. */
function CameraFeed({
  payload,
  onRegister,
  onSize
}: {
  payload: OutputPayload
  onRegister: (element: HTMLVideoElement | null) => void
  onSize: (width: number, height: number) => void
}): JSX.Element {
  const ref = useRef<HTMLVideoElement | null>(null)
  const register = useRef(onRegister)
  register.current = onRegister
  const size = useRef(onSize)
  size.current = onSize

  useEffect(() => {
    let stream: MediaStream | null = null
    let cancelled = false
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: payload.cameraDeviceId
            ? { deviceId: { exact: payload.cameraDeviceId } }
            : true,
          audio: false
        })
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop())
          return
        }
        if (ref.current) {
          ref.current.srcObject = stream
          void ref.current.play().catch(() => undefined)
          register.current(ref.current)
        }
      } catch {
        /* sin permiso o sin cámara */
      }
    })()
    return () => {
      cancelled = true
      stream?.getTracks().forEach((track) => track.stop())
      register.current(null)
    }
  }, [payload.cameraDeviceId])

  return (
    <video
      ref={ref}
      className="output-media"
      playsInline
      muted
      onLoadedMetadata={(event) =>
        size.current(event.currentTarget.videoWidth, event.currentTarget.videoHeight)
      }
    />
  )
}

export default function OutputView(): JSX.Element {
  const [layers, setLayers] = useState<Layer[]>([])
  /** Rejilla de ajuste para alinear el proyector sobre la superficie. */
  const [grid, setGrid] = useState(false)
  /** Tamaño real del lienzo de salida, en píxeles. */
  const [stage, setStage] = useState({ w: 0, h: 0 })
  /** Tamaño nativo del medio de cada capa. */
  const [mediaSizes, setMediaSizes] = useState<Record<string, { w: number; h: number }>>({})
  const rootRef = useRef<HTMLDivElement | null>(null)
  const sequence = useRef(0)
  const fadeTimers = useRef(new Map<string, number>())
  const activeTokens = useRef(new Map<string, number>())
  const videoRefs = useRef(new Map<string, HTMLVideoElement>())

  useEffect(() => {
    const element = rootRef.current
    if (!element) return
    const measure = (): void => {
      const rect = element.getBoundingClientRect()
      setStage((prev) =>
        Math.abs(prev.w - rect.width) < 0.5 && Math.abs(prev.h - rect.height) < 0.5
          ? prev
          : { w: rect.width, h: rect.height }
      )
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const rememberSize = (id: string, width: number, height: number): void => {
    if (width <= 0 || height <= 0) return
    setMediaSizes((prev) =>
      prev[id]?.w === width && prev[id]?.h === height ? prev : { ...prev, [id]: { w: width, h: height } }
    )
  }

  useEffect(() => {
    return api.onOutput((event) => {
      if (event.type === 'show') {
        const payload = event.payload
        const token = ++sequence.current
        activeTokens.current.set(payload.cueId, token)

        const pending = fadeTimers.current.get(payload.cueId)
        if (pending !== undefined) {
          window.clearTimeout(pending)
          fadeTimers.current.delete(payload.cueId)
        }

        // La capa nueva va arriba; si el mismo cue ya estaba, se reemplaza.
        setLayers((prev) => [
          ...prev.filter((layer) => layer.id !== payload.cueId),
          {
            id: payload.cueId,
            token,
            payload,
            visible: false,
            fade: Math.max(0.05, payload.fadeIn)
          }
        ])

        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => {
            setLayers((prev) =>
              prev.map((layer) =>
                layer.id === payload.cueId && layer.token === token
                  ? { ...layer, visible: true }
                  : layer
              )
            )
          })
        })
        return
      }

      if (event.type === 'pause' || event.type === 'resume') {
        const video = videoRefs.current.get(event.cueId)
        if (!video) return
        if (event.type === 'pause') video.pause()
        else void video.play().catch(() => undefined)
        return
      }

      if (event.type === 'pattern') {
        setGrid(event.on)
        return
      }

      // clear: sólo retira esa capa; las demás siguen en pantalla.
      const token = activeTokens.current.get(event.cueId)
      const fade = Math.max(0.05, event.fadeOut)
      setLayers((prev) =>
        prev.map((layer) =>
          layer.id === event.cueId ? { ...layer, visible: false, fade } : layer
        )
      )

      const previous = fadeTimers.current.get(event.cueId)
      if (previous !== undefined) window.clearTimeout(previous)
      const timer = window.setTimeout(() => {
        fadeTimers.current.delete(event.cueId)
        setLayers((prev) =>
          prev.filter((layer) => !(layer.id === event.cueId && layer.token === token))
        )
      }, fade * 1000 + 150)
      fadeTimers.current.set(event.cueId, timer)
    })
  }, [])

  useEffect(() => {
    const timers = fadeTimers.current
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer)
      timers.clear()
    }
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      // Escape sale de pantalla completa sin disparar el pánico del show.
      if (event.key === 'Escape') {
        void api.outputFullscreen(false)
        return
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return
      // El resto de teclas se tratan en la ventana principal: GO, flechas,
      // pánico, rejilla (G) y atajos de cue siguen funcionando con la salida
      // enfocada.
      event.preventDefault()
      void api.forwardOutputKey({
        key: event.key,
        code: event.code,
        shift: event.shiftKey,
        control: event.ctrlKey,
        alt: event.altKey,
        meta: event.metaKey,
        repeat: event.repeat
      })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const mappedLayers = layers.filter((layer) => layer.payload.testPattern)
  const measureFor = (layer: Layer): { w: number; h: number } =>
    mediaSizes[layer.id] ?? { w: 16, h: 9 }

  return (
    <div ref={rootRef} className="output" onDoubleClick={() => void api.toggleOutputFullscreen()}>
      <div className="output-stage">
        {layers.map((layer) => {
          const size = measureFor(layer)
          const corners = normalizeCorners(layer.payload.corners)
          const box = fitRect(size.w, size.h, stage.w, stage.h, layer.payload.fit)
          return (
            <div
              key={layer.token}
              className="output-layer"
              style={{
                opacity: layer.visible ? clamp(layer.payload.opacity, 0, 1) : 0,
                transition: `opacity ${layer.fade}s ease`
              }}
            >
              {box.w > 0 && (
                <div
                  className="output-box"
                  style={{
                    left: box.x,
                    top: box.y,
                    width: box.w,
                    height: box.h,
                    transform: `translate(${layer.payload.offsetX ?? 0}%, ${
                      layer.payload.offsetY ?? 0
                    }%) scale(${layer.payload.scale > 0 ? layer.payload.scale : 1}) rotate(${
                      layer.payload.rotation ?? 0
                    }deg)`
                  }}
                >
                  <div
                    className="output-warp"
                    style={{ transform: quadTransform(box.w, box.h, corners) }}
                  >
                    {layer.payload.kind === 'camera' ? (
                      <CameraFeed
                        payload={layer.payload}
                        onRegister={(element) => {
                          if (element) videoRefs.current.set(layer.id, element)
                          else videoRefs.current.delete(layer.id)
                        }}
                        onSize={(width, height) => rememberSize(layer.id, width, height)}
                      />
                    ) : layer.payload.kind === 'video' ? (
                      <video
                        ref={(element) => {
                          if (element) videoRefs.current.set(layer.id, element)
                          else videoRefs.current.delete(layer.id)
                        }}
                        className="output-media"
                        src={layer.payload.url}
                        autoPlay
                        playsInline
                        onLoadedMetadata={(event) => {
                          const video = event.currentTarget
                          rememberSize(layer.id, video.videoWidth, video.videoHeight)
                          applySegment(video, layer.payload)
                        }}
                        onTimeUpdate={(event) => {
                          const video = event.currentTarget
                          const { startTime, endTime, loop } = layer.payload
                          if (endTime > startTime && video.currentTime >= endTime - 0.02) {
                            if (loop) video.currentTime = startTime
                            else video.pause()
                          }
                        }}
                        onEnded={(event) => {
                          if (layer.payload.loop) {
                            event.currentTarget.currentTime = layer.payload.startTime
                            void event.currentTarget.play().catch(() => undefined)
                          }
                        }}
                      />
                    ) : (
                      <img
                        className="output-media"
                        src={layer.payload.url}
                        alt=""
                        onLoad={(event) =>
                          rememberSize(
                            layer.id,
                            event.currentTarget.naturalWidth,
                            event.currentTarget.naturalHeight
                          )
                        }
                      />
                    )}
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>

      {grid && (
        <div className="output-grid" aria-hidden>
          <svg viewBox="0 0 100 100" preserveAspectRatio="none">
            <defs>
              <pattern id="gridSmall" width="5" height="5" patternUnits="userSpaceOnUse">
                <path d="M 5 0 L 0 0 0 5" fill="none" stroke="rgba(90,210,255,0.28)" strokeWidth="0.15" />
              </pattern>
              <pattern id="gridBig" width="25" height="25" patternUnits="userSpaceOnUse">
                <rect width="25" height="25" fill="url(#gridSmall)" />
                <path d="M 25 0 L 0 0 0 25" fill="none" stroke="rgba(90,210,255,0.6)" strokeWidth="0.35" />
              </pattern>
            </defs>
            <rect width="100" height="100" fill="url(#gridBig)" />
            <circle cx="50" cy="50" r="35" fill="none" stroke="rgba(255,180,84,0.85)" strokeWidth="0.4" />
            <path d="M 50 0 V 100 M 0 50 H 100" stroke="rgba(255,180,84,0.9)" strokeWidth="0.4" />
            <rect x="5" y="5" width="90" height="90" fill="none" stroke="rgba(255,92,92,0.7)" strokeWidth="0.3" strokeDasharray="2 1" />
          </svg>
        </div>
      )}

      {stage.w > 0 && mappedLayers.length > 0 && (
        <svg
          className="output-quads"
          viewBox={`0 0 ${stage.w} ${stage.h}`}
          preserveAspectRatio="none"
          aria-hidden
        >
          {mappedLayers.map((layer) => {
            const size = measureFor(layer)
            const corners = normalizeCorners(layer.payload.corners)
            const box = fitRect(size.w, size.h, stage.w, stage.h, layer.payload.fit)
            if (box.w <= 0) return null
            const points = cornersToSurface(corners, box, {
              scale: layer.payload.scale > 0 ? layer.payload.scale : 1,
              offsetX: layer.payload.offsetX ?? 0,
              offsetY: layer.payload.offsetY ?? 0,
              rotation: layer.payload.rotation ?? 0
            })
            return (
              <g key={layer.token}>
                <polygon
                  className="output-quad"
                  points={points.map((point) => `${point.x},${point.y}`).join(' ')}
                />
                {quadMesh(points, 4).map(([from, to], index) => (
                  <line
                    key={index}
                    className="output-quad-line"
                    x1={from.x}
                    y1={from.y}
                    x2={to.x}
                    y2={to.y}
                  />
                ))}
              </g>
            )
          })}
        </svg>
      )}

      {layers.length === 0 && (
        <div className="output-idle">
          <div className="output-logo">
            <svg viewBox="0 0 24 24" width="46" height="46" aria-hidden>
              <path
                d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v13a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 18.5z"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.2"
                opacity="0.4"
              />
              <path d="M10 8.2v7.6l6-3.8z" fill="currentColor" opacity="0.5" />
            </svg>
          </div>
          <div className="output-label">Salida ShowCue</div>
          <div className="output-hint">
            Doble clic para pantalla completa · G para la rejilla de ajuste
          </div>
        </div>
      )}
    </div>
  )
}

/** Coloca el video en su punto de entrada, ajusta volumen y salida de audio. */
function applySegment(video: HTMLVideoElement, payload: OutputPayload): void {
  video.volume = clamp(payload.volume, 0, 1)
  const sink = video as HTMLVideoElement & { setSinkId?: (id: string) => Promise<void> }
  if (typeof sink.setSinkId === 'function') {
    sink.setSinkId(payload.deviceId || '').catch(() => undefined)
  }
  const start = Math.max(0, payload.startTime || 0)
  if (start > 0 && Math.abs(video.currentTime - start) > 0.15) video.currentTime = start
}
