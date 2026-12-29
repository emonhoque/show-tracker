'use client'

// Community trend chart (Recap, Phase 8 refinement; MAINT-14 adds the yearly trend): two views of the same counts —
// a line chart and a grid (a real table). Members are chosen with toggle chips that double as the legend (colour
// swatch plus name, never colour alone), so a busy period can be narrowed to a few lines; the first few on the
// leaderboard and the viewer start selected. Months the current year has not reached are left blank rather than
// drawn as zero.
import { useMemo, useState, type ReactNode } from 'react'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { BarChart3, TrendingUp } from 'lucide-react'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { SegmentedControl } from '@/components/ui/segmented-control'

interface ChartSeries {
  name: string
  displayName: string
  /** What tells this member apart from another one here with the same name (`sameNameDetails`): their username. */
  detail?: string
  monthlyCounts: number[]
  color: string
}

interface YearChartSeries {
  name: string
  displayName: string
  detail?: string
  counts: number[]
  color: string
}

interface TrendColumn {
  label: string
  /** The label on a narrow screen, where twelve full ones collide. */
  short: string
  header?: ReactNode
  future?: boolean
}

interface RecapChartProps {
  data: ChartSeries[]
  year: number
  /** Months the year has reached (12 when complete). */
  monthsCovered?: number
  /** Series keys selected at first (defaults to the first four). */
  initialSelected?: readonly string[]
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const TREND_DEFAULT_SERIES = 4

function ColumnTick({ x = 0, y = 0, payload, columns }: { x?: number | string; y?: number | string; payload?: { index?: number; value?: string }; columns: readonly TrendColumn[] }) {
  const column = columns[payload?.index ?? -1] ?? columns.find((entry) => entry.label === payload?.value)
  return (
    <text x={x} y={y} dy="0.9em" textAnchor="middle" fontSize={12} fill="var(--muted-foreground)">
      <tspan className="recap-wide">{column?.label}</tspan><tspan className="recap-narrow">{column?.short}</tspan>
    </text>
  )
}

function TrendChart({ series, columns, gridLabel, caption, emptyMessage, initialSelected }: {
  series: YearChartSeries[]
  columns: TrendColumn[]
  gridLabel: string
  caption: string
  emptyMessage: string
  initialSelected?: readonly string[]
}) {
  const [chartType, setChartType] = useState<'line' | 'grid'>('line')
  const [selected, setSelected] = useState<ReadonlySet<string>>(
    () => new Set(initialSelected ?? series.slice(0, TREND_DEFAULT_SERIES).map((entry) => entry.name)),
  )
  const shown = series.filter((entry) => selected.has(entry.name))
  const chartData = useMemo(() => columns.map((column, index) => {
    const point: Record<string, string | number | null> = { label: column.label }
    for (const entry of series) point[`member:${entry.name}`] = column.future ? null : entry.counts[index]
    return point
  }), [series, columns])

  if (series.length === 0) return <p className="recap-empty">{emptyMessage}</p>

  const toggle = (name: string) => setSelected((current) => {
    const next = new Set(current)
    if (next.has(name)) next.delete(name)
    else next.add(name)
    return next
  })
  const allShown = shown.length === series.length

  return (
    <div className="recap-trend">
      <div className="recap-trend-bar">
        <ChipGroup label="Members shown in the chart" className="recap-trend-members">
          {series.map((entry) => (
            <FilterChip key={entry.name} selected={selected.has(entry.name)} onClick={() => toggle(entry.name)}
              icon={<span className="recap-trend-swatch" style={{ background: entry.color }} aria-hidden="true" />}>
              {entry.displayName}{entry.detail && <span className="font-normal opacity-80">{entry.detail}</span>}
            </FilterChip>
          ))}
          <FilterChip selected={allShown} onClick={() => setSelected(allShown
            ? new Set(series.slice(0, TREND_DEFAULT_SERIES).map((entry) => entry.name))
            : new Set(series.map((entry) => entry.name)))}>
            {allShown ? `Top ${TREND_DEFAULT_SERIES} only` : 'Show everyone'}
          </FilterChip>
        </ChipGroup>
        <SegmentedControl
          label="Chart type"
          value={chartType}
          onValueChange={setChartType}
          hideLabelOnMobile
          options={[
            { value: 'line', label: 'Lines', icon: <TrendingUp aria-hidden="true" />, ariaLabel: 'Line chart' },
            { value: 'grid', label: gridLabel, icon: <BarChart3 aria-hidden="true" />, ariaLabel: gridLabel },
          ]}
        />
      </div>

      {shown.length === 0 ? (
        <p className="recap-empty">Choose at least one member to chart.</p>
      ) : chartType === 'line' ? (
        <div className="recap-trend-plot" aria-hidden="true">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartData} accessibilityLayer={false} margin={{ top: 12, right: 12, left: -12, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--border)" />
              <XAxis dataKey="label" tick={<ColumnTick columns={columns} />} tickLine={false} axisLine={{ stroke: 'var(--border)' }} interval={0} minTickGap={0} />
              <YAxis tick={{ fontSize: 12, fill: 'var(--muted-foreground)' }} tickLine={false} axisLine={false} allowDecimals={false} width={36} />
              <Tooltip
                cursor={{ stroke: 'var(--border)' }}
                contentStyle={{ background: 'var(--popover)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--popover-foreground)', fontSize: 12, padding: '6px 10px' }}
                labelStyle={{ color: 'var(--popover-foreground)', fontWeight: 700 }}
                itemStyle={{ color: 'var(--popover-foreground)', padding: 0 }}
                itemSorter={(item) => -(Number(item.value) || 0)}
              />
              {shown.map((entry) => (
                <Line key={entry.name} type="linear" dataKey={`member:${entry.name}`} name={entry.detail ? `${entry.displayName} ${entry.detail}` : entry.displayName} stroke={entry.color}
                  strokeWidth={2.25} dot={{ r: 2.5, fill: entry.color, strokeWidth: 0 }} activeDot={{ r: 4.5 }} connectNulls={false} isAnimationActive={false} />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      ) : null}

      {/* The grid is the table view; under the line view the same table stays available to assistive technology. */}
      {shown.length > 0 && (
        <div className={chartType === 'grid' ? 'recap-trend-table-wrap' : 'sr-only'}>
          <table className="recap-trend-table">
            <caption className="sr-only">{caption}</caption>
            <thead>
              <tr>
                <th scope="col">Member</th>
                {columns.map((column) => <th key={column.label} scope="col">{column.header ?? column.label}</th>)}
                <th scope="col">Total</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((entry) => {
                const peak = Math.max(...entry.counts)
                return (
                  <tr key={entry.name}>
                    <th scope="row">
                      <span className="recap-trend-swatch" style={{ background: entry.color }} aria-hidden="true" />
                      {entry.displayName}{entry.detail && <span className="font-normal"> {entry.detail}</span>}
                    </th>
                    {entry.counts.map((count, index) => (
                      <td key={columns[index].label} data-state={columns[index].future ? 'future' : count === 0 ? 'zero' : count === peak ? 'peak' : 'value'}>
                        {columns[index].future ? <span className="sr-only">not reached</span> : count}
                      </td>
                    ))}
                    <td className="recap-trend-total">{entry.counts.reduce((sum, count) => sum + count, 0)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="recap-footnote">Past shows marked Went; Maybe, Didn’t go and upcoming shows never count. Up to eight members from the top of the leaderboard.</p>
    </div>
  )
}

export function RecapChart({ data, year, monthsCovered = 12, initialSelected }: RecapChartProps) {
  const columns = useMemo(
    () => MONTHS.map((label, index) => ({ label, short: label[0], future: index >= monthsCovered })),
    [monthsCovered],
  )
  const series = useMemo(
    () => data.map((entry) => ({ name: entry.name, displayName: entry.displayName, detail: entry.detail, counts: entry.monthlyCounts, color: entry.color })),
    [data],
  )
  return (
    <TrendChart
      series={series}
      columns={columns}
      gridLabel="Month grid"
      caption={`Shows attended each month of ${year}, by member${monthsCovered < 12 ? '; later months not reached yet' : ''}`}
      emptyMessage={`No attendance to chart for ${year}`}
      initialSelected={initialSelected}
    />
  )
}

export function RecapYearTrend({ data, years, initialSelected, onPickYear }: {
  data: YearChartSeries[]
  years: number[]
  initialSelected?: readonly string[]
  onPickYear: (year: number) => void
}) {
  const columns = useMemo(
    () => years.map((year) => ({
      label: String(year),
      short: `’${String(year).slice(2)}`,
      header: (
        <button type="button" className="recap-link" onClick={() => onPickYear(year)} aria-label={`Open ${year}`}>
          {year}
        </button>
      ),
    })),
    [years, onPickYear],
  )
  return (
    <TrendChart
      series={data}
      columns={columns}
      gridLabel="Year grid"
      caption="Shows attended each year, by member; the current year is still in progress"
      emptyMessage="No attendance to chart"
      initialSelected={initialSelected}
    />
  )
}
