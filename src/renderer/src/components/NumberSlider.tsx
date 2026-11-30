import { useEffect, useRef, useState } from 'react'

/**
 * Barra deslizadora con un campo numérico al lado: se puede arrastrar o
 * escribir un valor intermedio exacto (por ejemplo 37,5 %). El texto sólo se
 * sincroniza con el valor cuando el campo no tiene el foco, para no pelear con
 * lo que el usuario está escribiendo.
 */
export default function NumberSlider({
  value,
  onChange,
  min,
  max,
  step = 1,
  digits = 0,
  suffix = '',
  title,
  compact
}: {
  value: number
  onChange: (value: number) => void
  min: number
  max: number
  step?: number
  digits?: number
  suffix?: string
  title?: string
  compact?: boolean
}): JSX.Element {
  const format = (input: number): string => {
    const safe = Number.isFinite(input) ? input : min
    return digits > 0 ? safe.toFixed(digits).replace('.', ',') : String(Math.round(safe))
  }

  const [text, setText] = useState(() => format(value))
  const editing = useRef(false)

  useEffect(() => {
    if (!editing.current) setText(format(value))
  }, [value, digits])

  const clampValue = (raw: number): number => {
    const stepped = step > 0 ? Math.round(raw / step) * step : raw
    return Math.min(max, Math.max(min, Number(stepped.toFixed(4))))
  }

  const commit = (raw: string): void => {
    const parsed = Number(raw.replace(',', '.').trim())
    const next = Number.isFinite(parsed) ? clampValue(parsed) : clampValue(value)
    setText(format(next))
    if (next !== value) onChange(next)
  }

  return (
    <div className={compact ? 'slider-row compact' : 'slider-row'} title={title}>
      <input
        type="range"
        className="slider"
        min={min}
        max={max}
        step={step}
        value={Math.min(max, Math.max(min, Number.isFinite(value) ? value : min))}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <input
        className="input mono slider-input"
        inputMode="decimal"
        value={text}
        onFocus={(event) => {
          editing.current = true
          // Al entrar se selecciona el valor: escribir sustituye, no añade.
          event.currentTarget.select()
        }}
        onChange={(event) => {
          const raw = event.target.value
          setText(raw)
          const parsed = Number(raw.replace(',', '.'))
          // Mientras se escribe sólo se aplican valores ya válidos y completos.
          if (raw.trim() !== '' && Number.isFinite(parsed) && parsed >= min && parsed <= max) {
            onChange(parsed)
          }
        }}
        onBlur={(event) => {
          editing.current = false
          commit(event.target.value)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
      />
      {suffix && <span className="mono slider-value">{suffix}</span>}
    </div>
  )
}
