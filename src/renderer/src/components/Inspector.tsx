import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type {
  AudioCue,
  AudioEq,
  Cue,
  DisplayInfo,
  FixtureProfile,
  GroupMember,
  PatchFixture,
  VideoCue
} from '@shared/types'
import { api } from '../lib/bridge'
import { comboFromEvent, isReservedCombo } from '../lib/triggers'
import { useShowStore } from '../lib/store'
import { listDevices, listOutputDevices, requestDeviceLabels } from '../lib/audio'
import {
  cueByIdMap,
  cueDuration,
  formatClock,
  formatGainDb,
  formatPercent,
  formatSeconds,
  toNumber
} from '../lib/format'
import { mediaUrl, probeDuration } from '../lib/media'
import { cueTypeLabel, NEUTRAL_FRAME } from '../lib/cues'
import { defaultCorners } from '../lib/geometry'
import { addTag, allTags, tagColor } from '../lib/tags'
import Waveform from './Waveform'
import CuePreview from './CuePreview'
import NumberSlider from './NumberSlider'

function Field({
  label,
  hint,
  children,
  wide
}: {
  label: string
  hint?: string
  children: ReactNode
  wide?: boolean
}): JSX.Element {
  return (
    <div className={`field ${wide ? 'wide' : ''}`}>
      <span className="field-label">{label}</span>
      <div className="field-control">{children}</div>
      {hint && <span className="field-hint">{hint}</span>}
    </div>
  )
}

function NumberField({
  value,
  onChange,
  step = 0.1,
  min = 0,
  placeholder
}: {
  value: number
  onChange: (value: number) => void
  step?: number
  min?: number
  placeholder?: string
}): JSX.Element {
  const ref = useRef<HTMLInputElement | null>(null)
  const [text, setText] = useState(formatSeconds(value))

  useEffect(() => {
    if (document.activeElement !== ref.current) setText(formatSeconds(value))
  }, [value])

  return (
    <input
      ref={ref}
      className="input mono"
      inputMode="decimal"
      value={text}
      step={step}
      min={min}
      placeholder={placeholder}
      onChange={(event) => {
        setText(event.target.value)
        const parsed = toNumber(event.target.value, Number.NaN)
        if (Number.isFinite(parsed)) onChange(Math.max(min, parsed))
      }}
      onBlur={() => setText(formatSeconds(value))}
    />
  )
}

function TextField({
  value,
  onChange,
  placeholder
}: {
  value: string
  onChange: (value: string) => void
  placeholder?: string
}): JSX.Element {
  return (
    <input
      className="input"
      value={value}
      spellCheck={false}
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)}
    />
  )
}

function Toggle({
  checked,
  onChange,
  label
}: {
  checked: boolean
  onChange: (value: boolean) => void
  label: string
}): JSX.Element {
  return (
    <button
      type="button"
      className={`toggle ${checked ? 'on' : ''}`}
      onClick={() => onChange(!checked)}
      aria-pressed={checked}
    >
      <span className="toggle-track">
        <span className="toggle-knob" />
      </span>
      <span className="toggle-label">{label}</span>
    </button>
  )
}

function VolumeControl({
  value,
  onChange,
  label = 'Volumen'
}: {
  value: number
  onChange: (value: number) => void
  label?: string
}): JSX.Element {
  return (
    <div className="field wide">
      <span className="field-label">{label}</span>
      <NumberSlider
        value={Math.round(value * 100)}
        min={0}
        max={100}
        onChange={(next) => onChange(next / 100)}
        suffix={formatGainDb(value)}
        title="Arrastra o escribe un porcentaje exacto"
      />
    </div>
  )
}

function EqBand({
  label,
  hint,
  value,
  onChange
}: {
  label: string
  hint?: string
  value: number
  onChange: (value: number) => void
}): JSX.Element {
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      <NumberSlider
        value={value}
        min={-12}
        max={12}
        step={0.5}
        digits={1}
        suffix="dB"
        onChange={onChange}
        title="Arrastra o escribe una ganancia exacta"
      />
      {hint && <span className="field-hint">{hint}</span>}
    </div>
  )
}

const FLAT_EQ: AudioEq = { low: 0, mid: 0, high: 0, highPass: 0 }

function AudioEqSection({
  eq,
  onChange
}: {
  eq: AudioEq
  onChange: (eq: AudioEq) => void
}): JSX.Element {
  return (
    <>
      <div className="field-row">
        <EqBand
          label="Graves"
          hint="200 Hz"
          value={eq.low}
          onChange={(low) => onChange({ ...eq, low })}
        />
        <EqBand
          label="Medios"
          hint="1 kHz"
          value={eq.mid}
          onChange={(mid) => onChange({ ...eq, mid })}
        />
      </div>
      <div className="field-row">
        <EqBand
          label="Agudos"
          hint="4 kHz"
          value={eq.high}
          onChange={(high) => onChange({ ...eq, high })}
        />
        <Field label="Corte de graves" hint="Filtro paso alto">
          <select
            className="input select"
            value={String(eq.highPass ?? 0)}
            onChange={(event) => onChange({ ...eq, highPass: Number(event.target.value) })}
          >
            <option value="0">Desactivado</option>
            <option value="60">60 Hz</option>
            <option value="80">80 Hz</option>
            <option value="120">120 Hz</option>
            <option value="200">200 Hz</option>
          </select>
        </Field>
      </div>
      <button className="btn small ghost" onClick={() => onChange({ ...FLAT_EQ })}>
        Respuesta plana
      </button>
    </>
  )
}

function TagEditor({
  tags,
  suggestions,
  onChange
}: {
  tags: string[]
  suggestions: string[]
  onChange: (tags: string[]) => void
}): JSX.Element {
  const [draft, setDraft] = useState('')
  const commit = (value: string): void => {
    const next = addTag(tags, value)
    if (next !== tags) onChange(next)
    setDraft('')
  }

  return (
    <div className="field wide">
      <span className="field-label">Etiquetas</span>
      <div className="tag-editor">
        {tags.map((tag) => (
          <span
            key={tag}
            className="tag-chip"
            style={{ color: tagColor(tag), borderColor: `${tagColor(tag)}55` }}
          >
            {tag}
            <button
              type="button"
              className="tag-remove"
              title="Quitar etiqueta"
              onClick={() => onChange(tags.filter((item) => item !== tag))}
            >
              ✕
            </button>
          </span>
        ))}
        <input
          className="input tag-input"
          value={draft}
          list="showcue-tag-suggestions"
          spellCheck={false}
          placeholder="Añadir etiqueta…"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ',') {
              event.preventDefault()
              commit(draft)
            } else if (event.key === 'Backspace' && !draft && tags.length > 0) {
              onChange(tags.slice(0, -1))
            }
          }}
          onBlur={() => commit(draft)}
        />
        <datalist id="showcue-tag-suggestions">
          {suggestions
            .filter((item) => !tags.includes(item))
            .map((item) => (
              <option key={item} value={item} />
            ))}
        </datalist>
      </div>
    </div>
  )
}

function RandomMembersEditor({
  cue,
  all,
  onChange
}: {
  cue: Cue & { type: 'random' }
  all: Cue[]
  onChange: (members: string[]) => void
}): JSX.Element {
  const candidates = all.filter(
    (candidate) =>
      candidate.id !== cue.id && candidate.type !== 'group' && candidate.type !== 'random'
  )

  return (
    <div className="field wide">
      <span className="field-label">Cues entre los que elegir</span>
      {candidates.length === 0 ? (
        <div className="field-hint">
          Añade antes los cues que forman la pila (por ejemplo, los logos).
        </div>
      ) : (
        <div className="target-grid">
          {candidates.map((candidate) => {
            const active = cue.members.includes(candidate.id)
            return (
              <button
                key={candidate.id}
                type="button"
                className={`target-chip ${active ? 'on' : ''}`}
                onClick={() =>
                  onChange(
                    active
                      ? cue.members.filter((id) => id !== candidate.id)
                      : [...cue.members, candidate.id]
                  )
                }
              >
                <span className="target-num mono">{candidate.number}</span>
                <span className="target-name">{candidate.name}</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

function FileBox({
  path,
  onChoose,
  onClear
}: {
  path: string
  onChoose: () => void
  onClear: () => void
}): JSX.Element {
  return (
    <div className="file-box">
      <div className="file-meta">
        {path ? (
          <span className="file-path mono" title={path}>
            {path}
          </span>
        ) : (
          <span className="file-empty">Sin archivo asignado</span>
        )}
      </div>
      <div className="file-actions">
        <button className="btn small" onClick={onChoose}>
          Elegir…
        </button>
        {path && (
          <button className="btn small ghost" onClick={onClear}>
            Quitar
          </button>
        )}
      </div>
    </div>
  )
}

function TargetPicker({
  cue,
  all,
  onChange
}: {
  cue: Cue
  all: Cue[]
  onChange: (targets: string[]) => void
}): JSX.Element {
  const targets = cue.type === 'stop' || cue.type === 'fade' ? cue.targets : []
  const candidates = all.filter(
    (candidate) =>
      candidate.id !== cue.id &&
      (candidate.type === 'audio' || candidate.type === 'video' || candidate.type === 'group')
  )

  return (
    <div className="field wide">
      <span className="field-label">Cues afectados</span>
      {candidates.length === 0 ? (
        <div className="field-hint">Todavía no hay otros cues en la lista.</div>
      ) : (
        <div className="target-grid">
          {candidates.map((candidate) => {
            const active = targets.includes(candidate.id)
            return (
              <button
                key={candidate.id}
                type="button"
                className={`target-chip ${active ? 'on' : ''}`}
                onClick={() => {
                  const next = active
                    ? targets.filter((id) => id !== candidate.id)
                    : [...targets, candidate.id]
                  onChange(next)
                }}
              >
                <span className="target-num mono">{candidate.number}</span>
                <span className="target-name">{candidate.name}</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

function outputSummary(cue: Cue | undefined, displays: DisplayInfo[]): string {
  if (!cue) return ''
  if (cue.type === 'dmx') return `DMX U${cue.universe}`
  if (cue.type === 'video') {
    const display = displays.find((item) => item.id === (cue.displayId ?? ''))
    return display ? display.label.split(' · ')[0] : 'Salida principal'
  }
  if (cue.type === 'audio') return cue.deviceId ? 'Altavoz asignado' : 'Altavoz predeterminado'
  return ''
}

function GroupMembersEditor({
  cue,
  all,
  displays,
  onChange
}: {
  cue: Cue & { type: 'group' }
  all: Cue[]
  displays: DisplayInfo[]
  onChange: (members: GroupMember[]) => void
}): JSX.Element {
  const candidates = all.filter(
    (candidate) => candidate.id !== cue.id && candidate.type !== 'group'
  )
  const used = new Set(cue.members.map((member) => member.cueId))
  const available = candidates.filter((candidate) => !used.has(candidate.id))

  return (
    <div className="field wide">
      <span className="field-label">Miembros</span>
      <div className="member-list">
        {cue.members.length === 0 && (
          <div className="field-hint">Añade cues para dispararlos juntos con un solo GO.</div>
        )}
        {cue.members.map((member, index) => {
          const child = all.find((candidate) => candidate.id === member.cueId)
          return (
            <div className="member-row" key={`${member.cueId}-${index}`}>
              <span className="member-label">
                <span className="target-num mono">{child?.number ?? '?'}</span>
                {child?.name ?? 'Cue eliminado'}
                <span className="member-output">{outputSummary(child, displays)}</span>
              </span>
              <div className="member-delay">
                <NumberField
                  value={member.delay}
                  onChange={(delay) => {
                    const next = cue.members.map((item, i) =>
                      i === index ? { ...item, delay } : item
                    )
                    onChange(next)
                  }}
                />
                <span className="field-hint">s</span>
              </div>
              <button
                className="btn tiny ghost"
                onClick={() => onChange(cue.members.filter((_, i) => i !== index))}
                title="Quitar miembro"
              >
                ✕
              </button>
            </div>
          )
        })}
      </div>

      {available.length > 0 && (
        <select
          className="input select"
          value=""
          onChange={(event) => {
            if (!event.target.value) return
            onChange([...cue.members, { cueId: event.target.value, delay: 0 }])
          }}
        >
          <option value="">Añadir cue al grupo…</option>
          {available.map((candidate) => (
            <option key={candidate.id} value={candidate.id}>
              {candidate.number} · {candidate.name} ({cueTypeLabel(candidate.type)})
            </option>
          ))}
        </select>
      )}
    </div>
  )
}

export default function Inspector(): JSX.Element {
  const cues = useShowStore((state) => state.cues)
  const selectedId = useShowStore((state) => state.selectedId)
  const updateCue = useShowStore((state) => state.updateCue)
  const removeCue = useShowStore((state) => state.removeCue)
  const duplicateCue = useShowStore((state) => state.duplicateCue)
  const moveCue = useShowStore((state) => state.moveCue)
  const toast = useShowStore((state) => state.toast)

  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [displays, setDisplays] = useState<DisplayInfo[]>([])
  const [fixtures, setFixtures] = useState<FixtureProfile[]>([])
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([])
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([])
  const patchList = useShowStore((state) => state.patch)
  const groups = useShowStore((state) => state.settings.speakerGroups ?? [])

  const cue = cues.find((candidate) => candidate.id === selectedId)
  const byId = useMemo(() => cueByIdMap(cues), [cues])
  const tagSuggestions = useMemo(() => allTags(cues), [cues])
  const listSuggestions = useMemo(
    () =>
      [...new Set(cues.map((item) => item.list ?? ''))]
        .filter((list) => list !== '')
        .sort((a, b) => a.localeCompare(b, 'es')),
    [cues]
  )

  useEffect(() => {
    void listOutputDevices().then(setDevices)
    void api.listDisplays().then(setDisplays)
    void api.listFixtures().then(setFixtures)
    void listDevices('audioinput').then(setInputs)
    void listDevices('videoinput').then(setCameras)
  }, [])

  const importFixtures = async (): Promise<void> => {
    const list = await api.importFixtures()
    setFixtures(list)
    if (list.length === 0) {
      toast('No se importó ningún perfil (se esperan .gdtf o .json)', 'info')
      return
    }
    toast(`${list.length} perfil(es) en la librería DMX`, 'success')
  }

  const refreshDevices = async (): Promise<void> => {
    await api.allowDevices()
    await requestDeviceLabels()
    setDevices(await listOutputDevices())
  }

  const update = (id: string, patch: Record<string, unknown>): void => updateCue(id, patch)

  const chooseFile = async (target: AudioCue | VideoCue): Promise<void> => {
    const files = await api.pickMedia()
    const wanted =
      target.type === 'audio'
        ? files.filter((file) => file.kind === 'audio')
        : files.filter((file) => file.kind === 'video' || file.kind === 'image')
    if (wanted.length === 0) {
      toast('Selecciona un archivo compatible', 'info')
      return
    }
    const file = wanted[0]
    update(target.id, {
      filePath: file.path,
      fileName: file.name,
      mediaDuration: 0,
      ...(target.type === 'video'
        ? { mediaKind: file.kind === 'image' ? 'image' : 'video' }
        : {})
    })
    const duration = await probeDuration(
      mediaUrl(file.path),
      target.type === 'audio' ? 'audio' : 'video'
    )
    if (duration > 0) updateCue(target.id, { mediaDuration: duration })
  }

  if (!cue) {
    const totalDuration = cues.reduce((sum, item) => {
      const value = cueDuration(item, byId)
      return sum + (Number.isFinite(value) ? value : 0)
    }, 0)
    return (
      <aside className="inspector">
        <div className="insp-empty">
          <div className="insp-empty-mark">◈</div>
          <h2>Nada seleccionado</h2>
          <p className="muted">
            Selecciona un cue de la lista para editar sus parámetros. Los cambios se guardan solos.
          </p>
          <dl className="summary">
            <div>
              <dt>Cues</dt>
              <dd className="mono">{cues.length}</dd>
            </div>
            <div>
              <dt>Duración total</dt>
              <dd className="mono">{formatClock(totalDuration)}</dd>
            </div>
          </dl>
          <div className="tip-card">
            <strong>Flujo rápido</strong>
            <ol>
              <li>Arrastra audio o video a la ventana.</li>
              <li>Pulsa <kbd>Espacio</kbd> para ejecutar.</li>
              <li>Usa <kbd>Esc</kbd> como pánico.</li>
            </ol>
          </div>
        </div>
      </aside>
    )
  }

  const duration = cueDuration(cue, byId)
  const index = cues.findIndex((item) => item.id === cue.id)
  const dmxFixture =
    cue.type === 'dmx' && cue.fixtureId
      ? fixtures.find((item) => item.id === cue.fixtureId)
      : undefined
  const dmxMode =
    cue.type === 'dmx' && dmxFixture
      ? dmxFixture.modes.find((mode) => mode.name === cue.fixtureMode) ?? dmxFixture.modes[0]
      : undefined
  const dmxPatchIds = cue.type === 'dmx' ? cue.patchIds ?? [] : []
  // Proporción real del lienzo de salida (pantalla elegida o principal).
  const cueDisplayId = cue.type === 'video' ? cue.displayId ?? '' : ''
  const stageDisplay =
    displays.find((item) => item.id === cueDisplayId) ?? displays.find((item) => item.primary)
  const stageAspect =
    stageDisplay && stageDisplay.width > 0 && stageDisplay.height > 0
      ? stageDisplay.width / stageDisplay.height
      : 16 / 9

  /** Suma o quita un fixture del patch dentro del mismo cue DMX. */
  const togglePatchFixture = (entry: PatchFixture): void => {
    if (cue.type !== 'dmx') return
    const ids = cue.patchIds ?? []
    if (ids.includes(entry.id)) {
      const nextIds = ids.filter((value) => value !== entry.id)
      const legacy = !cue.channels.some((item) => item.patchId)
      const start = Math.max(1, Math.round(entry.startAddress))
      const end = start + Math.max(1, entry.channelCount) - 1
      update(cue.id, {
        patchIds: nextIds,
        patchId: nextIds[0] ?? '',
        channels: cue.channels.filter((item) =>
          item.patchId === entry.id
            ? false
            : legacy && item.channel >= start && item.channel <= end
              ? false
              : true
        )
      })
      return
    }
    const mode = fixtures
      .find((item) => item.id === entry.fixtureId)
      ?.modes.find((item) => item.name === entry.fixtureMode)
    if (!mode) {
      toast('Ese fixture no tiene perfil en la librería; impórtalo primero', 'info')
      return
    }
    if (cue.channels.some((item) => item.patchId) && cue.universe !== entry.universe) {
      toast('Los fixtures agrupados deben estar en el mismo universo', 'info')
      return
    }
    const start = Math.max(1, Math.min(512, Math.round(entry.startAddress)))
    const used = new Set(cue.channels.map((item) => item.channel))
    let overlap = 0
    const added = mode.channels
      .map((channel) => ({
        channel: start + channel.offset - 1,
        value: 0,
        name: channel.name,
        patchId: entry.id
      }))
      .filter((channel) => {
        if (channel.channel < 1 || channel.channel > 512) return false
        if (used.has(channel.channel)) {
          overlap += 1
          return false
        }
        return true
      })
    if (overlap > 0) toast(`${overlap} canal(es) ya existían y se han respetado`, 'info')
    // Cues antiguos sin marcas: atribuye sus canales al primer fixture del patch.
    const legacy = !cue.channels.some((item) => item.patchId)
    const first = ids.length === 1 ? patchList.find((item) => item.id === ids[0]) : undefined
    const tagged = legacy && first
      ? cue.channels.map((item) =>
          item.channel >= first.startAddress &&
          item.channel < first.startAddress + Math.max(1, first.channelCount)
            ? { ...item, patchId: first.id }
            : item
        )
      : cue.channels
    update(cue.id, {
      patchIds: [...ids, entry.id],
      patchId: ids[0] ?? entry.id,
      universe: cue.channels.length === 0 ? entry.universe : cue.universe,
      channels: [...tagged, ...added]
    })
  }

  return (
    <aside className="inspector">
      <div className="insp-head">
        <div className="insp-head-top">
          <span className={`type-chip t-${cue.type}`}>{cueTypeLabel(cue.type)}</span>
          <span className="insp-duration mono" title="Duración calculada">
            {Number.isFinite(duration) ? formatClock(duration) : '∞'}
          </span>
        </div>
        <input
          className="insp-name"
          value={cue.name}
          spellCheck={false}
          onChange={(event) => update(cue.id, { name: event.target.value })}
          aria-label="Nombre del cue"
        />
        <div className="insp-number">
          <span className="hash">#</span>
          <TextField
            value={cue.number}
            onChange={(number) => update(cue.id, { number })}
          />
        </div>
      </div>

      <div className="insp-body">
        {cue.type === 'audio' && (
          <>
            <section className="insp-section">
              <h3>Origen</h3>
              <Field label="Tipo" hint="Archivo del disco o entrada en directo">
                <select
                  className="input select"
                  value={cue.sourceKind ?? 'file'}
                  onChange={(event) => update(cue.id, { sourceKind: event.target.value })}
                >
                  <option value="file">Archivo</option>
                  <option value="microphone">Micrófono en directo</option>
                </select>
              </Field>
              {(cue.sourceKind ?? 'file') === 'microphone' ? (
                <Field label="Entrada de audio" hint="Suena hasta que se pare el cue">
                  <select
                    className="input select"
                    value={cue.inputDeviceId ?? ''}
                    onChange={(event) => update(cue.id, { inputDeviceId: event.target.value })}
                  >
                    <option value="">Micrófono predeterminado</option>
                    {inputs.map((device, index) => (
                      <option key={device.deviceId || index} value={device.deviceId}>
                        {device.label || `Entrada ${index + 1}`}
                      </option>
                    ))}
                  </select>
                </Field>
              ) : (
                <FileBox
                  path={cue.fileName || cue.filePath}
                  onChoose={() => void chooseFile(cue)}
                  onClear={() => update(cue.id, { filePath: '', fileName: '', mediaDuration: 0 })}
                />
              )}
              {(cue.sourceKind ?? 'file') !== 'microphone' && cue.filePath && (
                <Waveform
                  path={cue.filePath}
                  start={cue.startTime}
                  end={cue.endTime > cue.startTime ? cue.endTime : cue.mediaDuration}
                  duration={cue.mediaDuration}
                />
              )}
              <div className="field-row">
                <Field label="Inicio" hint={cue.mediaDuration > 0 ? formatClock(cue.mediaDuration) : undefined}>
                  <NumberField
                    value={cue.startTime}
                    onChange={(startTime) => update(cue.id, { startTime })}
                  />
                </Field>
                <Field label="Fin" hint="0 = final">
                  <NumberField
                    value={cue.endTime}
                    onChange={(endTime) => update(cue.id, { endTime })}
                  />
                </Field>
              </div>
            </section>

            <section className="insp-section">
              <h3>Nivel</h3>
              <VolumeControl
                value={cue.volume}
                onChange={(volume) => update(cue.id, { volume })}
              />
              <div className="field-row">
                <Field label="Fade in">
                  <NumberField value={cue.fadeIn} onChange={(fadeIn) => update(cue.id, { fadeIn })} />
                </Field>
                <Field label="Fade out">
                  <NumberField
                    value={cue.fadeOut}
                    onChange={(fadeOut) => update(cue.id, { fadeOut })}
                  />
                </Field>
              </div>
              <Field label="Curva de fade">
                <select
                  className="input select"
                  value={cue.fadeCurve ?? 'linear'}
                  onChange={(event) => update(cue.id, { fadeCurve: event.target.value })}
                >
                  <option value="linear">Lineal</option>
                  <option value="exponential">Exponencial</option>
                  <option value="s">Curva S</option>
                  <option value="log">Logarítmica</option>
                </select>
              </Field>
              <div className="field-row">
                <Field label="Panorama" hint={cue.pan === 0 ? 'Centro' : cue.pan < 0 ? 'Izquierda' : 'Derecha'}>
                  <NumberSlider
                    value={Math.round(cue.pan * 100)}
                    min={-100}
                    max={100}
                    onChange={(value) => update(cue.id, { pan: value / 100 })}
                    suffix="%"
                  />
                </Field>
                <Field label="Velocidad" hint="1.00 = normal">
                  <NumberField
                    value={cue.rate}
                    min={0.1}
                    onChange={(rate) => update(cue.id, { rate })}
                  />
                </Field>
              </div>
            </section>

            <section className="insp-section">
              <h3>Ajustes de audio</h3>
              <AudioEqSection eq={cue.eq ?? FLAT_EQ} onChange={(eq) => update(cue.id, { eq })} />
            </section>

            <section className="insp-section">
              <h3>Reproducción</h3>
              <div className="toggle-row">
                <Toggle
                  checked={cue.loop}
                  onChange={(loop) => update(cue.id, { loop })}
                  label="Bucle"
                />
              </div>
              {cue.loop && (
                <Field label="Repeticiones" hint="0 = infinito">
                  <NumberField
                    value={cue.loopCount}
                    step={1}
                    onChange={(loopCount) => update(cue.id, { loopCount })}
                  />
                </Field>
              )}
              <Field label="Salida de audio">
                <div className="device-row">
                  <select
                    className="input select"
                    value={cue.deviceId}
                    onChange={(event) => update(cue.id, { deviceId: event.target.value })}
                  >
                    <option value="">Predeterminada del sistema</option>
                    {devices.map((device, deviceIndex) => (
                      <option key={device.deviceId || deviceIndex} value={device.deviceId}>
                        {device.label || `Salida ${deviceIndex + 1}`}
                      </option>
                    ))}
                  </select>
                  <button className="btn small ghost" onClick={() => void refreshDevices()} title="Detectar dispositivos">
                    ↻
                  </button>
                </div>
              </Field>
              <Field label="Grupo de altavoces" hint="Destino y nivel del equipo de sonido">
                <select
                  className="input select"
                  value={cue.groupId ?? ''}
                  onChange={(event) => update(cue.id, { groupId: event.target.value })}
                >
                  <option value="">Sin grupo (salida del cue)</option>
                  {groups.map((group) => (
                    <option key={group.id} value={group.id}>
                      {group.name} · {Math.round(group.level * 100)}%
                    </option>
                  ))}
                </select>
              </Field>
            </section>
          </>
        )}

        {cue.type === 'video' && (
          <>
            <CuePreview
              cue={cue}
              outputLabel={outputSummary(cue, displays) || 'Salida principal'}
              stageAspect={stageAspect}
              onChange={(patch) => updateCue(cue.id, patch as Record<string, unknown>)}
            />

            <section className="insp-section">
              <h3>Media</h3>
              <Field label="Origen" hint="Archivo del disco o cámara en directo">
                <select
                  className="input select"
                  value={cue.sourceKind ?? 'file'}
                  onChange={(event) => update(cue.id, { sourceKind: event.target.value })}
                >
                  <option value="file">Archivo o imagen</option>
                  <option value="camera">Cámara en directo</option>
                </select>
              </Field>
              {(cue.sourceKind ?? 'file') === 'camera' ? (
                <Field label="Cámara" hint="Se captura en la ventana de salida">
                  <select
                    className="input select"
                    value={cue.cameraDeviceId ?? ''}
                    onChange={(event) => update(cue.id, { cameraDeviceId: event.target.value })}
                  >
                    <option value="">Cámara predeterminada</option>
                    {cameras.map((device, index) => (
                      <option key={device.deviceId || index} value={device.deviceId}>
                        {device.label || `Cámara ${index + 1}`}
                      </option>
                    ))}
                  </select>
                </Field>
              ) : (
                <FileBox
                  path={cue.fileName || cue.filePath}
                  onChoose={() => void chooseFile(cue)}
                  onClear={() =>
                    update(cue.id, {
                      filePath: '',
                      fileName: '',
                      mediaDuration: 0,
                      mediaKind: 'video'
                    })
                  }
                />
              )}
              <div className="field-hint">
                Se muestra en la ventana de salida. Ábrela con el botón «Salida».
              </div>
              <div className="field-row">
                <Field
                  label="Inicio"
                  hint={cue.mediaDuration > 0 ? `Archivo: ${formatClock(cue.mediaDuration)}` : 'segundo del video'}
                >
                  <NumberField
                    value={cue.startTime ?? 0}
                    onChange={(startTime) => update(cue.id, { startTime })}
                  />
                </Field>
                <Field label="Fin" hint="0 = final del archivo">
                  <NumberField
                    value={cue.endTime ?? 0}
                    onChange={(endTime) => update(cue.id, { endTime })}
                  />
                </Field>
              </div>
              <Field label="Duración" hint="0 = todo el tramo recortado">
                <NumberField
                  value={cue.duration}
                  onChange={(value) => update(cue.id, { duration: value })}
                />
              </Field>
              {cue.mediaDuration > 0 && (
                <div className="trim-readout mono">
                  tramo {formatClock(cue.startTime ?? 0)} →{' '}
                  {formatClock(cue.endTime > 0 ? cue.endTime : cue.mediaDuration)} ·{' '}
                  {formatClock(cueDuration(cue, byId))}
                </div>
              )}
            </section>

            <section className="insp-section">
              <h3>Presentación</h3>
              <VolumeControl value={cue.volume} onChange={(volume) => update(cue.id, { volume })} />
              <div className="field-row">
                <Field label="Fade in">
                  <NumberField value={cue.fadeIn} onChange={(fadeIn) => update(cue.id, { fadeIn })} />
                </Field>
                <Field label="Fade out">
                  <NumberField value={cue.fadeOut} onChange={(fadeOut) => update(cue.id, { fadeOut })} />
                </Field>
              </div>
              <Field label="Opacidad">
                <NumberSlider
                  value={Math.round(cue.opacity * 100)}
                  min={0}
                  max={100}
                  onChange={(value) => update(cue.id, { opacity: value / 100 })}
                  suffix="%"
                />
              </Field>
              <div className="toggle-row">
                <Toggle
                  checked={cue.loop}
                  onChange={(loop) => update(cue.id, { loop })}
                  label="Bucle"
                />
              </div>
            </section>

            <section className="insp-section">
              <h3>Ajustes de imagen</h3>
              <Field label="Ajuste" hint="Cómo encaja el medio en la superficie de proyección">
                <select
                  className="input select"
                  value={cue.fit}
                  onChange={(event) => update(cue.id, { fit: event.target.value })}
                >
                  <option value="contain">Completo (contain)</option>
                  <option value="cover">Rellenar y recortar (cover)</option>
                  <option value="stretch">Estirar a la superficie</option>
                  <option value="none">Tamaño original (100 %)</option>
                </select>
              </Field>
              <Field label="Escala" hint="Amplía o reduce sobre ese encuadre">
                <NumberSlider
                  value={Math.round((cue.scale || 1) * 100)}
                  min={10}
                  max={400}
                  onChange={(value) => update(cue.id, { scale: value / 100 })}
                  suffix="%"
                />
              </Field>
              <div className="field-row">
                <Field label="Desplazar X" hint="% del ancho del medio">
                  <NumberSlider
                    value={Math.round(cue.offsetX ?? 0)}
                    min={-100}
                    max={100}
                    onChange={(value) => update(cue.id, { offsetX: value })}
                    suffix="%"
                  />
                </Field>
                <Field label="Desplazar Y" hint="% del alto del medio">
                  <NumberSlider
                    value={Math.round(cue.offsetY ?? 0)}
                    min={-100}
                    max={100}
                    onChange={(value) => update(cue.id, { offsetY: value })}
                    suffix="%"
                  />
                </Field>
              </div>
              <Field label="Rotación" hint="Grados, para proyectores montados en ángulo">
                <NumberSlider
                  value={Math.round(cue.rotation ?? 0)}
                  min={-180}
                  max={180}
                  onChange={(value) => update(cue.id, { rotation: value })}
                  suffix="°"
                />
              </Field>
              <div className="field-row">
                <Field
                  label="Malla de mapping"
                  hint="Dibuja la malla y las esquinas guardadas en la salida al ejecutar el cue"
                >
                  <Toggle
                    checked={cue.testPattern === true}
                    onChange={(testPattern) => update(cue.id, { testPattern })}
                    label={cue.testPattern ? 'Sí' : 'No'}
                  />
                </Field>
                <Field label="Encuadre">
                  <button
                    className="btn small ghost"
                    onClick={() => update(cue.id, { ...NEUTRAL_FRAME })}
                  >
                    Restablecer
                  </button>
                </Field>
              </div>
              <div className="field-row">
                <Field
                  label="Deformación"
                  hint="Se edita arrastrando las esquinas de la vista previa con «Mapear»; se guarda en el cue"
                >
                  <button
                    className="btn small ghost"
                    onClick={() => update(cue.id, { corners: defaultCorners() })}
                  >
                    Restablecer esquinas
                  </button>
                </Field>
                <Field label="Imagen recordada" hint="Miniatura y encuadre guardados para comparar">
                  {cue.reference ? (
                    <button
                      className="btn small ghost"
                      onClick={() => update(cue.id, { reference: undefined })}
                    >
                      Olvidar imagen
                    </button>
                  ) : (
                    <span className="field-hint">Usa «Recordar imagen» en la vista previa</span>
                  )}
                </Field>
              </div>
            </section>

            <section className="insp-section">
              <h3>Salida</h3>
              <Field label="Pantalla" hint="Se abre la ventana de salida en ese monitor">
                <div className="device-row">
                  <select
                    className="input select"
                    value={cue.displayId ?? ''}
                    onChange={(event) => update(cue.id, { displayId: event.target.value })}
                  >
                    <option value="">Salida principal</option>
                    {displays.map((display) => (
                      <option key={display.id || 'main'} value={display.id}>
                        {display.label}
                        {display.primary ? ' (principal)' : ''}
                      </option>
                    ))}
                  </select>
                  <button
                    className="btn small ghost"
                    onClick={() => void api.ensureOutput(cue.displayId ?? '')}
                    title="Abrir la ventana de salida de esa pantalla"
                  >
                    Abrir
                  </button>
                </div>
              </Field>
              <Field label="Salida de audio">
                <select
                  className="input select"
                  value={cue.deviceId ?? ''}
                  onChange={(event) => update(cue.id, { deviceId: event.target.value })}
                >
                  <option value="">Predeterminada del sistema</option>
                  {devices.map((device, deviceIndex) => (
                    <option key={device.deviceId || deviceIndex} value={device.deviceId}>
                      {device.label || `Salida ${deviceIndex + 1}`}
                    </option>
                  ))}
                </select>
              </Field>
              <div className="field-row">
                <Field label="Rejilla del proyector" hint="Alinea el proyector sin ejecutar el cue">
                  <div className="device-row">
                    <button
                      className="btn small"
                      onClick={() => {
                        const displayId = cue.displayId ?? ''
                        void api.ensureOutput(displayId).then(() =>
                          api.outputEvent({ type: 'pattern', displayId, on: true })
                        )
                      }}
                    >
                      Mostrar
                    </button>
                    <button
                      className="btn small ghost"
                      onClick={() =>
                        void api.outputEvent({
                          type: 'pattern',
                          displayId: cue.displayId ?? '',
                          on: false
                        })
                      }
                    >
                      Ocultar
                    </button>
                  </div>
                </Field>
              </div>
              <div className="field-hint">
                Cada cue puede ir a una pantalla distinta y sacar su audio por un altavoz
                distinto. Los grupos reparten sus miembros entre salidas. La rejilla también se
                enciende y apaga con la tecla G en la ventana de salida.
              </div>
            </section>
          </>
        )}

        {cue.type === 'group' && (
          <section className="insp-section">
            <h3>Grupo</h3>
            <GroupMembersEditor
              cue={cue}
              all={cues}
              displays={displays}
              onChange={(members) => update(cue.id, { members })}
            />
            <div className="field-hint">
              Todos los miembros arrancan con el GO del grupo; el retardo permite escalonarlos.
            </div>
          </section>
        )}

        {cue.type === 'random' && (
          <section className="insp-section">
            <h3>Aleatorio</h3>
            <RandomMembersEditor
              cue={cue}
              all={cues}
              onChange={(members) => update(cue.id, { members })}
            />
            <div className="field-row">
              <Field label="Por GO" hint="Cuántos cues dispara cada vez">
                <NumberField
                  value={cue.count ?? 1}
                  step={1}
                  min={1}
                  onChange={(count) => update(cue.id, { count: Math.max(1, Math.round(count)) })}
                />
              </Field>
              <Field label="Sin repetir" hint="Recorre el grupo antes de repetir">
                <Toggle
                  checked={cue.avoidRepeat !== false}
                  onChange={(avoidRepeat) => update(cue.id, { avoidRepeat })}
                  label={cue.avoidRepeat !== false ? 'Sí' : 'No'}
                />
              </Field>
            </div>
            <div className="field-hint">
              Cada GO muestra una pieza al azar de las marcadas. Pensado para pilas de logos: el
              cue no retiene la lista, así el siguiente GO puede ir enseguida.
            </div>
          </section>
        )}

        {cue.type === 'timeline' && (
          <section className="insp-section">
            <h3>Línea de tiempo</h3>
            <Field label="Duración" hint="0 = hasta el último evento">
              <NumberField
                value={cue.duration}
                onChange={(duration) => update(cue.id, { duration })}
              />
            </Field>
            <div className="field wide">
              <span className="field-label">Eventos</span>
              <div className="member-list">
                {cue.entries.length === 0 && (
                  <div className="field-hint">
                    Sin eventos. Graba con REC y pulsa GO en cada cue, o añade uno a mano.
                  </div>
                )}
                {cue.entries.map((entry, index) => {
                  const child = cues.find((item) => item.id === entry.cueId)
                  return (
                    <div className="member-row" key={`${entry.cueId}-${index}`}>
                      <span className="member-label">
                        <span className="target-num mono">{child?.number ?? '?'}</span>
                        {child?.name ?? 'Cue eliminado'}
                      </span>
                      <div className="member-delay">
                        <NumberField
                          value={entry.at}
                          onChange={(at) =>
                            update(cue.id, {
                              entries: cue.entries.map((item, i) =>
                                i === index ? { ...item, at } : item
                              )
                            })
                          }
                        />
                        <span className="field-hint">s</span>
                      </div>
                      <button
                        className="btn tiny ghost"
                        title="Quitar evento"
                        onClick={() =>
                          update(cue.id, {
                            entries: cue.entries.filter((_, i) => i !== index)
                          })
                        }
                      >
                        ✕
                      </button>
                    </div>
                  )
                })}
              </div>
              <select
                className="input select"
                value=""
                onChange={(event) => {
                  if (!event.target.value) return
                  const last = cue.entries.reduce((max, item) => Math.max(max, item.at), 0)
                  update(cue.id, {
                    entries: [
                      ...cue.entries,
                      { cueId: event.target.value, at: Math.round((last + 1) * 100) / 100 }
                    ]
                  })
                }}
              >
                <option value="">Añadir evento…</option>
                {cues
                  .filter((item) => item.id !== cue.id && item.type !== 'timeline')
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.number} · {item.name} ({cueTypeLabel(item.type)})
                    </option>
                  ))}
              </select>
            </div>
            <div className="field-hint">
              Reproduce los eventos en sus segundos. Mientras suena, la prioridad GO/línea de
              tiempo de los ajustes decide si el operador puede saltar cue a mano.
            </div>
          </section>
        )}

        {cue.type === 'wait' && (
          <section className="insp-section">
            <h3>Espera</h3>
            <Field label="Duración" hint="Cuenta el tiempo del show">
              <NumberField value={cue.duration} onChange={(value) => update(cue.id, { duration: value })} />
            </Field>
          </section>
        )}

        {cue.type === 'memo' && (
          <section className="insp-section">
            <h3>Nota</h3>
            <Field label="Duración" hint="0 = paso instantáneo">
              <NumberField value={cue.duration} onChange={(value) => update(cue.id, { duration: value })} />
            </Field>
          </section>
        )}

        {cue.type === 'stop' && (
          <section className="insp-section">
            <h3>Stop</h3>
            <Field label="Fade out" hint="0 = corte seco">
              <NumberField value={cue.fadeOut} onChange={(value) => update(cue.id, { fadeOut: value })} />
            </Field>
            <TargetPicker
              cue={cue}
              all={cues}
              onChange={(targets) => update(cue.id, { targets })}
            />
          </section>
        )}

        {cue.type === 'fade' && (
          <section className="insp-section">
            <h3>Fade</h3>
            <Field label="Duración">
              <NumberField value={cue.duration} onChange={(value) => update(cue.id, { duration: value })} />
            </Field>
            <VolumeControl
              label="Volumen final"
              value={cue.volume}
              onChange={(volume) => update(cue.id, { volume })}
            />
            <TargetPicker
              cue={cue}
              all={cues}
              onChange={(targets) => update(cue.id, { targets })}
            />
          </section>
        )}

        {cue.type === 'dmx' && (
          <section className="insp-section">
            <h3>DMX (Art-Net)</h3>
            <div className="field-row">
              <Field label="Universo" hint="0-32767 (Art-Net empieza en 0)">
                <NumberField
                  value={cue.universe}
                  step={1}
                  min={0}
                  onChange={(universe) => update(cue.id, { universe })}
                />
              </Field>
              <Field label="Fade" hint="0 = cambio seco">
                <NumberField value={cue.fade} onChange={(fade) => update(cue.id, { fade })} />
              </Field>
            </div>
            <Field
              label="Fixtures del patch"
              hint="Marca varios para sumarlos en el mismo cue: sus canales se agrupan y se mueven en un solo GO"
            >
              <div className="patch-multi">
                {patchList.length === 0 && (
                  <span className="field-hint">
                    No hay fixtures en el patch del proyecto. Ábrelo con el botón «Patch».
                  </span>
                )}
                {patchList.map((entry) => {
                  const on = dmxPatchIds.includes(entry.id)
                  return (
                    <label className={`patch-pick ${on ? 'on' : ''}`} key={entry.id}>
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() => togglePatchFixture(entry)}
                      />
                      <span className="patch-pick-name">{entry.label}</span>
                      <span className="mono patch-pick-addr">
                        U{entry.universe} @{entry.startAddress}
                      </span>
                    </label>
                  )
                })}
              </div>
              {dmxPatchIds.length > 1 && (
                <span className="field-hint">
                  {dmxPatchIds.length} fixtures agrupados en este cue.
                </span>
              )}
            </Field>
            <div className="field wide">
              <span className="field-label">Fixture manual</span>
              <div className="device-row">
                <select
                  className="input select"
                  value={cue.fixtureId ?? ''}
                  onChange={(event) => {
                    const fixture = fixtures.find((item) => item.id === event.target.value)
                    update(cue.id, {
                      fixtureId: event.target.value,
                      fixtureMode: fixture?.modes[0]?.name ?? ''
                    })
                  }}
                >
                  <option value="">Sin fixture (canales manuales)</option>
                  {fixtures.map((fixture) => (
                    <option key={fixture.id} value={fixture.id}>
                      {fixture.manufacturer} · {fixture.name}
                    </option>
                  ))}
                </select>
                <button className="btn small" onClick={() => void importFixtures()}>
                  Importar GDTF
                </button>
              </div>
              <span className="field-hint">
                Solo para cues con canales a mano: al colocar sus canales se desagrupa el patch.
                Importa perfiles .gdtf o .json a la librería del equipo.
              </span>
            </div>
            {dmxFixture && (
              <>
                <div className="field-row">
                  <Field label="Modo" hint={`${dmxMode?.channels.length ?? 0} canales`}>
                    <select
                      className="input select"
                      value={dmxMode?.name ?? ''}
                      onChange={(event) => update(cue.id, { fixtureMode: event.target.value })}
                    >
                      {dmxFixture.modes.map((mode) => (
                        <option key={mode.name} value={mode.name}>
                          {mode.name} · {mode.channels.length} ch
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Dirección" hint="1-512">
                    <NumberField
                      value={cue.startAddress ?? 1}
                      step={1}
                      min={1}
                      onChange={(startAddress) => update(cue.id, { startAddress })}
                    />
                  </Field>
                </div>
                <button
                  className="btn small"
                  onClick={() => {
                    if (cue.type !== 'dmx' || !dmxMode) return
                    const start = Math.max(1, Math.min(512, Math.round(cue.startAddress ?? 1)))
                    update(cue.id, {
                      channels: dmxMode.channels
                        .map((channel) => ({
                          channel: start + channel.offset - 1,
                          value: 0,
                          name: channel.name
                        }))
                        .filter((channel) => channel.channel >= 1 && channel.channel <= 512),
                      patchIds: [],
                      patchId: '',
                      fixtureMode: dmxMode.name,
                      startAddress: start
                    })
                  }}
                >
                  Colocar canales del fixture
                </button>
              </>
            )}
            <div className="field wide">
              <span className="field-label">Canales</span>
              <div className="dmx-list">
                {cue.channels.length === 0 && (
                  <div className="field-hint">Añade los canales que debe fijar este cue.</div>
                )}
                {cue.channels.map((item, index) => (
                  <div className="dmx-row" key={index} title={item.name ?? undefined}>
                    <span className="dmx-tag">{item.name ? item.name.slice(0, 10) : 'CH'}</span>
                    <input
                      className="input mono dmx-num"
                      inputMode="numeric"
                      value={item.channel}
                      onChange={(event) => {
                        const channel = Math.max(
                          1,
                          Math.min(512, Math.round(toNumber(event.target.value, 1)))
                        )
                        update(cue.id, {
                          channels: cue.channels.map((entry, i) =>
                            i === index ? { ...entry, channel } : entry
                          )
                        })
                      }}
                    />
                    <input
                      type="range"
                      className="slider"
                      min={0}
                      max={255}
                      value={item.value}
                      onChange={(event) => {
                        const value = Number(event.target.value)
                        update(cue.id, {
                          channels: cue.channels.map((entry, i) =>
                            i === index ? { ...entry, value } : entry
                          )
                        })
                      }}
                    />
                    <input
                      className="input mono dmx-value"
                      inputMode="numeric"
                      value={item.value}
                      onChange={(event) => {
                        const value = Math.max(
                          0,
                          Math.min(255, Math.round(toNumber(event.target.value, 0)))
                        )
                        update(cue.id, {
                          channels: cue.channels.map((entry, i) =>
                            i === index ? { ...entry, value } : entry
                          )
                        })
                      }}
                    />
                    <button
                      className="btn tiny ghost"
                      title="Quitar canal"
                      onClick={() =>
                        update(cue.id, {
                          channels: cue.channels.filter((_, i) => i !== index)
                        })
                      }
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
              <button
                className="btn small"
                onClick={() => {
                  const used = new Set(cue.channels.map((item) => item.channel))
                  let channel = 1
                  while (used.has(channel) && channel < 512) channel += 1
                  update(cue.id, { channels: [...cue.channels, { channel, value: 255 }] })
                }}
              >
                + Añadir canal
              </button>
            </div>
            <div className="field-hint">
              Se envía al destino Art-Net configurado en Ajustes (universos desde 0). Si el envío
              DMX está desactivado, el cue se ejecuta sin emitir nada.
            </div>
          </section>
        )}

        <section className="insp-section">
          <h3>Ejecución</h3>
          <div className="field-row">
            <Field label="Pre-espera">
              <NumberField value={cue.preWait} onChange={(preWait) => update(cue.id, { preWait })} />
            </Field>
            <Field label="Post-espera">
              <NumberField value={cue.postWait} onChange={(postWait) => update(cue.id, { postWait })} />
            </Field>
          </div>
          <div className="toggle-row">
            <Toggle
              checked={cue.autoContinue}
              onChange={(autoContinue) => update(cue.id, { autoContinue })}
              label="Continuar automáticamente"
            />
          </div>
        </section>

        <section className="insp-section">
          <h3>Disparo</h3>
          <div className="toggle-row">
            <Toggle
              checked={cue.armed !== false}
              onChange={(armed) => update(cue.id, { armed })}
              label="Armado"
            />
          </div>
          <Field label="Atajo de teclado" hint="Pulsa una tecla con el campo enfocado">
            <input
              className="input mono"
              value={cue.hotkey || ''}
              placeholder="Sin asignar"
              readOnly
              onKeyDown={(event) => {
                event.preventDefault()
                event.stopPropagation()
                const combo = comboFromEvent(event.nativeEvent as KeyboardEvent)
                if (isReservedCombo(combo)) return
                update(cue.id, { hotkey: combo })
              }}
              onFocus={(event) => {
                event.currentTarget.value = cue.hotkey || ''
              }}
            />
            {cue.hotkey && (
              <button className="btn tiny ghost" onClick={() => update(cue.id, { hotkey: '' })}>
                Quitar
              </button>
            )}
          </Field>
          <div className="field-row">
            <Field label="Nota MIDI" hint="0-127, -1 = sin asignar">
                              <NumberField
                value={cue.midiNote ?? -1}
                min={-1}
                onChange={(midiNote) => update(cue.id, { midiNote })}
              />
            </Field>
            <Field label="Canal MIDI" hint="0 = cualquiera">
                              <NumberField
                value={cue.midiChannel ?? 0}
                min={0}
                onChange={(midiChannel) => update(cue.id, { midiChannel })}
              />
            </Field>
          </div>
        </section>

        <section className="insp-section">
          <h3>Organización</h3>
          <Field label="Lista" hint="Sub-cuelist del proyecto; vacío = lista principal">
            <input
              className="input"
              value={cue.list ?? ''}
              list="showcue-list-suggestions"
              spellCheck={false}
              placeholder="Principal"
              onChange={(event) => update(cue.id, { list: event.target.value })}
            />
            <datalist id="showcue-list-suggestions">
              {listSuggestions.map((list) => (
                <option key={list} value={list} />
              ))}
            </datalist>
          </Field>
          <TagEditor
            tags={cue.tags ?? []}
            suggestions={tagSuggestions}
            onChange={(tags) => update(cue.id, { tags })}
          />
          <div className="field-hint">
            Escribe y pulsa Intro para crear una etiqueta. Se usan para filtrar la lista de cues.
          </div>
        </section>

        <section className="insp-section">
          <h3>Notas</h3>
          <textarea
            className="input textarea"
            rows={3}
            value={cue.notes}
            placeholder="Indicaciones para el operador…"
            onChange={(event) => update(cue.id, { notes: event.target.value })}
          />
        </section>
      </div>

      <div className="insp-foot">
        <button className="btn small" onClick={() => moveCue(cue.id, -1)} disabled={index <= 0} title="Subir">
          ▲
        </button>
        <button
          className="btn small"
          onClick={() => moveCue(cue.id, 1)}
          disabled={index === cues.length - 1}
          title="Bajar"
        >
          ▼
        </button>
        <button className="btn small" onClick={() => duplicateCue(cue.id)}>
          Duplicar
        </button>
        <button className="btn small danger" onClick={() => removeCue(cue.id)}>
          Eliminar
        </button>
      </div>
    </aside>
  )
}
