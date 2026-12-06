'use client'

// Community monthly trend (Recap, Phase 8 refinement). Two views of the same monthly counts: a line chart and a month
// grid (a real table). Members are chosen with toggle chips that double as the legend (colour swatch plus name, never
// colour alone), so a busy year can be narrowed to a few lines; the first few on the leaderboard and the viewer start
// selected. Months the current year has not reached are left blank rather than drawn as zero.
import { useMemo, useState } from 'react'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { BarChart3, TrendingUp } from 'lucide-react'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { SegmentedControl } from '@/components/ui/segmented-control'

interface ChartSeries {
  name: string
  displayName: string
  monthlyCounts: number[]
  color: string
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

export function RecapChart({ data, year, monthsCovered = 12, initialSelected }: RecapChartProps) {
  const [chartType, setChartType] = useState<'line' | 'grid'>('line')
  const [selected, setSelected] = useState<ReadonlySet<string>>(
    () => new Set(initialSelected ?? data.slice(0, TREND_DEFAULT_SERIES).map((series) => series.name)),
  )
  const shown = data.filter((series) => selected.has(series.name))
  const chartData = useMemo(() => MONTHS.map((month, index) => {
    const point: Record<string, string | number | null> = { month }
    for (const series of data) point[`member:${series.name}`] = index < monthsCovered ? series.monthlyCounts[index] : null
    return point
  }), [data, monthsCovered])

  if (data.length === 0) return <p className="recap-empty">No attendance to chart for {year}</p>

  const toggle = (name: string) => setSelected((current) => {
    const next = new Set(current)
    if (next.has(name)) next.delete(name)
    else next.add(name)
    return next
  })
  const allShown = shown.length === data.length

  return (
    <div className="recap-trend">
      <div className="recap-trend-bar">
        <ChipGroup label="Members shown in the chart" className="recap-trend-members">
          {data.map((series) => (
            <FilterChip key={series.name} selected={selected.has(series.name)} onClick={() => toggle(series.name)}
              icon={<span className="recap-trend-swatch" style={{ background: series.color }} aria-hidden="true" />}>
              {series.displayName}
            </FilterChip>
          ))}
          <FilterChip selected={allShown} onClick={() => setSelected(allShown
            ? new Set(data.slice(0, TREND_DEFAULT_SERIES).map((series) => series.name))
            : new Set(data.map((series) => series.name)))}>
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
            { value: 'grid', label: 'Month grid', icon: <BarChart3 aria-hidden="true" />, ariaLabel: 'Month grid' },
          ]}
        />
      </div>

      {shown.length === 0 ? (
        <p className="recap-empty">Choose at least one member to chart.</p>
      ) : chartType === 'line' ? (
        <div className="recap-trend-plot" aria-hidden="true">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartData} margin={{ top: 12, right: 12, left: -12, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--border)" />
              <XAxis dataKey="month" tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} tickLine={false} axisLine={{ stroke: 'var(--border)' }} interval={0} minTickGap={0} />
              <YAxis tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} tickLine={false} axisLine={false} allowDecimals={false} width={36} />
              <Tooltip
                cursor={{ stroke: 'var(--border)' }}
                contentStyle={{ background: 'var(--popover)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--popover-foreground)', fontSize: 12, padding: '6px 10px' }}
                labelStyle={{ color: 'var(--popover-foreground)', fontWeight: 700 }}
                itemStyle={{ color: 'var(--popover-foreground)', padding: 0 }}
                itemSorter={(item) => -(Number(item.value) || 0)}
              />
              {shown.map((series) => (
                <Line key={series.name} type="monotone" dataKey={`member:${series.name}`} name={series.displayName} stroke={series.color}
                  strokeWidth={2.25} dot={{ r: 2.5, fill: series.color, strokeWidth: 0 }} activeDot={{ r: 4.5 }} connectNulls={false} isAnimationActive={false} />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      ) : null}

      {/* The month grid is the table view; under the line view the same table stays available to assistive technology. */}
      {shown.length > 0 && (
        <div className={chartType === 'grid' ? 'recap-trend-table-wrap' : 'sr-only'}>
          <table className="recap-trend-table">
            <caption className="sr-only">Shows attended each month of {year}, by member{monthsCovered < 12 ? '; later months not reached yet' : ''}</caption>
            <thead>
              <tr>
                <th scope="col">Member</th>
                {MONTHS.map((month) => <th key={month} scope="col">{month}</th>)}
                <th scope="col">Total</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((series) => {
                const peak = Math.max(...series.monthlyCounts)
                return (
                  <tr key={series.name}>
                    <th scope="row">
                      <span className="recap-trend-swatch" style={{ background: series.color }} aria-hidden="true" />
                      {series.displayName}
                    </th>
                    {series.monthlyCounts.map((count, index) => (
                      <td key={MONTHS[index]} data-state={index >= monthsCovered ? 'future' : count === 0 ? 'zero' : count === peak ? 'peak' : 'value'}>
                        {index >= monthsCovered ? <span className="sr-only">not reached</span> : count}
                      </td>
                    ))}
                    <td className="recap-trend-total">{series.monthlyCounts.reduce((sum, count) => sum + count, 0)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="recap-footnote">Started shows with a Going RSVP; Maybe, Not Going and upcoming shows never count. Up to eight members from the top of the leaderboard.</p>
    </div>
  )
}
