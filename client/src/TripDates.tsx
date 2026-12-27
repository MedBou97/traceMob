import { CalendarDays } from 'lucide-react'
import { isoDate, type emptyRange } from './tripQuery'

export function TripDates({ range, disabled, onChange, legend = 'Departure dates (Istanbul)' }: {
  legend?: string
  range: typeof emptyRange
  disabled: boolean
  onChange: (range: typeof emptyRange) => void
}) {
  return (
    <fieldset disabled={disabled} className="grid min-w-0 grid-cols-2 gap-2">
      <legend className="mb-1 text-xs">{legend}</legend>
      {(['from', 'to'] as const).map(key => {
        const label = key === 'from' ? 'From' : 'To'
        const update = (value: string) => onChange({ ...range, [key]: value })
        return (
          <div key={key} className="field min-w-0">
            <label htmlFor={key}>{label}</label>
            <div className="relative">
              <input id={key} className="control pr-8! pl-2!" placeholder="dd/mm/yy"
                maxLength={8} value={range[key]} onChange={e => update(e.target.value)} />
              <span className="absolute inset-y-0 right-0 grid w-8 place-items-center rounded focus-within:ring-2">
                <CalendarDays size={16} />
                <input type="date" aria-label={label + ' calendar'} min="2000-01-01" max="2099-12-31"
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                  value={isoDate(range[key]) ?? ''} onClick={e => e.currentTarget.showPicker?.()}
                  onChange={e => {
                    const value = e.target.value
                    if (!value) update('')
                    else if (e.target.validity.valid) update(value.slice(2).split('-').reverse().join('/'))
                  }} />
              </span>
            </div>
          </div>
        )
      })}
    </fieldset>
  )
}
