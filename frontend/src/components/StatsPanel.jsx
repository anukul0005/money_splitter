import { useState } from 'react'
import {
  Chart, BarElement, CategoryScale, LinearScale, Tooltip, Legend,
  ArcElement, DoughnutController, PieController, BarController,
  LineElement, PointElement, LineController, Filler,
} from 'chart.js'
import { Bar, Line, Pie } from 'react-chartjs-2'
import { dn } from '../utils/displayName'

Chart.register(BarElement, CategoryScale, LinearScale, Tooltip, Legend, ArcElement, DoughnutController, PieController, BarController, LineElement, PointElement, LineController, Filler)
Chart.defaults.font.family = "Num, 'IBM Plex Sans', system-ui, sans-serif"

const INR = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
const PALETTE = ['#ef4444','#f97316','#eab308','#22c55e','#06b6d4','#3b82f6','#8b5cf6','#ec4899']

// Inline plugin: draws % labels on doughnut slices (registered after definition)
const donutPctPlugin = {
  id: 'donutPct',
  afterDatasetsDraw(chart) {
    if (chart.config.type !== 'doughnut' && chart.config.type !== 'pie') return
    const { ctx } = chart
    chart.data.datasets.forEach((dataset, di) => {
      const meta = chart.getDatasetMeta(di)
      if (meta.hidden) return
      const total = dataset.data.reduce((s, v) => s + v, 0)
      if (total === 0) return
      meta.data.forEach((el, idx) => {
        const pct = Math.round((dataset.data[idx] / total) * 100)
        if (pct < 6) return   // a thin slice's label would run into its neighbours'
        const pos = el.tooltipPosition()
        ctx.save()
        ctx.fillStyle = '#fff'
        ctx.font = "bold 11px Num, 'IBM Plex Sans', system-ui, sans-serif"
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(`${pct}%`, pos.x, pos.y)
        ctx.restore()
      })
    })
  },
}
Chart.register(donutPctPlugin)

// Inline plugin: the amount at the end of each horizontal bar (the who-paid chart)
const barValuePlugin = {
  id: 'barValue',
  afterDatasetsDraw(chart, _args, opts) {
    if (!opts?.on || chart.config.options.indexAxis !== 'y') return
    const { ctx } = chart
    chart.data.datasets.forEach((dataset, di) => {
      const meta = chart.getDatasetMeta(di)
      if (meta.hidden) return
      meta.data.forEach((el, idx) => {
        const v = dataset.data[idx]
        ctx.save()
        ctx.fillStyle = '#111827'
        ctx.font = "bold 11px Num, 'IBM Plex Sans', system-ui, sans-serif"
        ctx.textAlign = 'left'
        ctx.textBaseline = 'middle'
        ctx.fillText(INR(v), Math.max(el.x, el.base) + 6, el.y)
        ctx.restore()
      })
    })
  },
}
Chart.register(barValuePlugin)

/**
 * The charts that used to live in a group's "Charts" tab.
 *
 * Nothing about the visuals changed — it just takes its numbers as props so
 * the same panel can render one group or a whole master group's worth of
 * groups combined.
 *
 *   stats    — { total, by_member: [{member,total_paid}], by_category: [{category,total}] }
 *   expenses — [{ date, amount }] across whatever scope is being shown
 *   isSolo   — single-person scope: leads with the daily line instead of by-person
 */
const MONTH_ABBR = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
// A daily view only reads as days up to about three months; past that the
// bars are thinner than a pixel and only the spikes show.
const MAX_DAILY_SPAN = 90
const RECENT_MONTHS = 12

// Date arithmetic on "YYYY-MM-DD" strings, in UTC so no timezone can shift a day.
const addDays = (iso, n) => {
  const d = new Date(iso + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000)
const nextMonth = (key) => {
  const [y, m] = key.split('-').map(Number)
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
}
// ₹2.5L / ₹40k / ₹600 - axis labels that stay short at any scale.
const compactINR = (v) =>
  v >= 100000 ? `₹${(v / 100000).toFixed(v % 100000 ? 1 : 0)}L`
    : v >= 1000 ? `₹${Math.round(v / 1000)}k`
    : `₹${Math.round(v)}`
const shade = (hex, alpha) => {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${alpha})`
}

export default function StatsPanel({ stats, expenses = [], isSolo = false }) {
  const [chartView, setChartView] = useState('member')
  const [hoveredDayIdx, setHoveredDayIdx] = useState(null)
  const [dayRange, setDayRange] = useState(30)
  // 'recent' (last 12 months), 'years', or a year ("2024") drilled into from 'years'.
  const [monthView, setMonthView] = useState('recent')
  // The day-by-day line: 0 = this month, 1-3 = the months before it.
  const [monthBack, setMonthBack] = useState(0)
  const [hoveredMonthDay, setHoveredMonthDay] = useState(null)
  const [catSel, setCatSel] = useState(null)   // the pie slice tapped
  // The pie's month: 0 = this month, 1-3 = the months before, 'all' = everything.
  const [catMonth, setCatMonth] = useState(0)

  if (!stats) return null

  // Horizontal bar chart (member names on y-axis)
  const memberChartData = {
    labels: stats.by_member?.map((x) => dn(x.member, stats.by_member.map((y) => y.member)).toUpperCase()) || [],
    datasets: [{
      label: 'Paid',
      data: stats.by_member?.map((x) => x.total_paid) || [],
      backgroundColor: PALETTE,
      borderRadius: 0,
      borderSkipped: false,
    }],
  }

  // This month and the three before it, for the month chips on both cards.
  const now0 = new Date()
  const monthChoices = [0, 1, 2, 3].map((back) => {
    const d = new Date(now0.getFullYear(), now0.getMonth() - back, 1)
    return { back, key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, y: d.getFullYear(), m: d.getMonth() }
  })
  const catKey = (c) => (c || 'Other').trim().toLowerCase()
  // Expenses carry their category when the server sends it; then the pie
  // can be cut to one month. Without it only the all-time split exists.
  const byMonth = expenses.some((e) => e.category !== undefined)
  const catMonthKey = catMonth === 'all' || !byMonth ? null : monthChoices[catMonth].key
  const catExpenses = byMonth ? expenses.filter((e) => !catMonthKey || (e.date || '').startsWith(catMonthKey)) : []
  const catMerge = {}
  if (byMonth) {
    catExpenses.forEach((e) => {
      const key = catKey(e.category)
      if (!catMerge[key]) catMerge[key] = { category: (e.category || 'Other').trim(), total: 0 }
      catMerge[key].total += e.amount
    })
  } else {
    (stats.by_category || []).forEach((c) => {
      const key = catKey(c.category)
      if (!catMerge[key]) catMerge[key] = { category: c.category, total: 0 }
      catMerge[key].total += c.total
    })
  }
  // Categories under 5% of the total - and any past the 7th - go into one
  // "Other" slice, which says which categories it holds. Thin slivers were
  // unreadable, and a colour never comes round twice.
  const catSorted = Object.values(catMerge).sort((a, b) => b.total - a.total)
  const catAll = catSorted.reduce((s, c) => s + c.total, 0)
  const catMain = catSorted.filter((c, i) => i < 7 && c.total / catAll >= 0.05)
  const catRest = catSorted.slice(catMain.length)
  const catData = catRest.length > 1
    ? [...catMain, { category: catMain.some((c) => catKey(c.category) === 'other') ? 'Rest' : 'Other', total: catRest.reduce((s, c) => s + c.total, 0), parts: catRest }]
    : catSorted.slice(0, 8)
  const catTotal = catAll
  const pickCat = (i) => setCatSel((cur) => (cur === i ? null : i))
  const catChartData = {
    labels: catData.map((c) => c.category),
    datasets: [{
      data: catData.map((c) => c.total),
      // the tapped slice pulls out; the rest fade back
      backgroundColor: catData.map((c, i) => {
        const col = c.parts ? '#94a3b8' : PALETTE[i]
        return catSel === null || catSel === i ? col : shade(col, 0.3)
      }),
      offset: catData.map((_, i) => (catSel === i ? 14 : 0)),
      borderColor: '#fff',
      borderWidth: 2,
      hoverOffset: 6,
    }],
  }
  const pieOptions = {
    animation: { duration: 250 },
    layout: { padding: 14 },
    onClick: (evt, elements) => { if (elements.length) pickCat(elements[0].index); else setCatSel(null) },
    plugins: {
      legend: { display: false },
      tooltip: {
        displayColors: false,
        callbacks: { label: (c) => ` ${INR(catData[c.dataIndex].total)} · ${Math.round((catData[c.dataIndex].total / catTotal) * 100)}%` },
      },
      donutPct: {},
    },
  }

  const hBarOptions = {
    indexAxis: 'y',
    responsive: true,
    plugins: {
      legend: { display: false },
      tooltip: { callbacks: { label: (c) => ` ${INR(c.parsed.x)}` } },
      barValue: { on: true },
    },
    scales: {
      // room past the longest bar for its amount
      x: { grace: '30%', ticks: { callback: (v) => compactINR(v), font: { size: 11, family: "Num, 'IBM Plex Sans'" } }, grid: { color: '#f1f5f9' } },
      y: { ticks: { font: { size: 12, family: "Num, 'IBM Plex Sans'" } }, grid: { display: false } },
    },
  }

  // ── Daily spend ────────────────────────────────────────────────────────
  const dailyMap = {}
  expenses.forEach((e) => {
    const d = (e.date || '').slice(0, 10)
    if (d.length === 10) dailyMap[d] = (dailyMap[d] || 0) + e.amount
  })
  const dailyEntries = Object.entries(dailyMap).sort(([a], [b]) => a.localeCompare(b))
  const firstDay = dailyEntries[0]?.[0]
  const lastDay  = dailyEntries[dailyEntries.length - 1]?.[0]
  const spanDays = firstDay ? daysBetween(firstDay, lastDay) + 1 : 0
  // Years of history: a recent window, picked with chips. A trip: all of it.
  const longSpan   = spanDays > MAX_DAILY_SPAN
  const windowDays = longSpan ? dayRange : spanDays
  // Every day in the window, ₹0 ones included - a day without spending is
  // information, and leaving it out made busy weeks look evenly spread.
  const dayKeys = lastDay ? Array.from({ length: windowDays }, (_, i) => addDays(lastDay, i - windowDays + 1)) : []
  const dayVals = dayKeys.map((k) => dailyMap[k] || 0)
  const windowTotal = dayVals.reduce((s, v) => s + v, 0)
  const activeDays  = dayVals.filter((v) => v > 0).length

  const isWeekend = (dateStr) => {
    const d = new Date(dateStr + 'T00:00:00Z').getUTCDay()
    return d === 0 || d === 6
  }
  const fmtDayLabel = (dateStr) => {
    const [, m, d] = dateStr.split('-')
    return `${MONTH_ABBR[parseInt(m) - 1]} ${parseInt(d)}`
  }
  const dayColors = dayKeys.map((k) => (isWeekend(k) ? '#f97316' : '#22c55e'))

  // A bar for every day of the window - ₹0 days as gaps - on an axis that
  // runs to the biggest day in it, so no amount is cut off.
  const dailyBarData = {
    labels: dayKeys.map(fmtDayLabel),
    datasets: [{
      label: 'Daily Spend',
      data: dayVals,
      backgroundColor: dayColors,
      borderRadius: 0,
      borderSkipped: false,
      barPercentage: 0.9,
      categoryPercentage: 0.95,
    }],
  }
  const dailyBarOptions = {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: {
        displayColors: false,
        callbacks: {
          title: (items) => {
            const k = dayKeys[items[0].dataIndex]
            return fmtDayLabel(k) + (isWeekend(k) ? ' · Weekend' : '')
          },
          label: (c) => ` ${INR(dayVals[c.dataIndex])}`,
        },
      },
    },
    onHover: (evt, elements) => {
      setHoveredDayIdx(elements.length > 0 ? elements[0].index : null)
    },
    scales: {
      x: {
        ticks: { font: { size: 11, family: "Num, 'IBM Plex Sans'" }, maxRotation: 0, autoSkip: true, maxTicksLimit: 6 },
        grid: { display: false },
      },
      y: {
        beginAtZero: true,
        ticks: { maxTicksLimit: 5, callback: compactINR, font: { size: 10, family: "Num, 'IBM Plex Sans'" } },
        grid: { color: '#f1f5f9' },
      },
    },
  }

  // ── Monthly / yearly spend ─────────────────────────────────────────────
  const monthlyMap = {}
  expenses.forEach((e) => {
    if (e.date && e.date.length >= 7) {
      const key = e.date.slice(0, 7)
      monthlyMap[key] = (monthlyMap[key] || 0) + e.amount
    }
  })
  // History usually starts thin - a single payment in a year the app wasn't
  // really used yet - and a near-empty first year drags the average down
  // and dwarfs nothing. Leading years with fewer than 12 days of spending
  // (under one a month) are left out of these charts and their averages.
  const spendDaysByYear = {}
  Object.entries(dailyMap).forEach(([d, v]) => {
    if (v > 0) spendDaysByYear[d.slice(0, 4)] = (spendDaysByYear[d.slice(0, 4)] || 0) + 1
  })
  const yearsWithData = Object.keys(spendDaysByYear).sort()
  const firstRealYear = yearsWithData.find((y) => spendDaysByYear[y] >= 12) || yearsWithData[0]
  const droppedYears = []
  if (yearsWithData.length && firstRealYear) {
    for (let y = Number(yearsWithData[0]); y < Number(firstRealYear); y++) droppedYears.push(String(y))
  }
  const monthsWithData = Object.keys(monthlyMap).filter((k) => !firstRealYear || k >= firstRealYear).sort()
  // Every calendar month from the first to the last, empty ones as ₹0, so
  // a gap reads as a gap instead of two far-apart months sitting side by side.
  const allMonthKeys = []
  if (monthsWithData.length) {
    for (let k = monthsWithData[0]; k <= monthsWithData[monthsWithData.length - 1]; k = nextMonth(k)) allMonthKeys.push(k)
  }
  const years = [...new Set(allMonthKeys.map((k) => k.slice(0, 4)))]
  const today = new Date()
  const thisMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`
  const thisYear = String(today.getFullYear())

  // [label, total, partial?, key] for whatever the chips select.
  let periods
  if (monthView === 'years') {
    periods = years.map((y) => [y, allMonthKeys.filter((k) => k.startsWith(y)).reduce((s, k) => s + (monthlyMap[k] || 0), 0), y === thisYear, y])
  } else {
    const keys = monthView === 'recent'
      ? allMonthKeys.slice(-RECENT_MONTHS)
      : allMonthKeys.filter((k) => k.startsWith(monthView))
    const withYear = monthView === 'recent' && new Set(keys.map((k) => k.slice(0, 4))).size > 1
    periods = keys.map((k) => {
      const [y, m] = k.split('-')
      return [`${MONTH_ABBR[parseInt(m) - 1]}${withYear ? ` '${y.slice(2)}` : ''}`, monthlyMap[k] || 0, k === thisMonth, k]
    })
  }
  // The period still under way would drag the average down - leave it out.
  const complete = periods.filter(([, , partial]) => !partial)
  const periodAvg = complete.length ? complete.reduce((s, [, v]) => s + v, 0) / complete.length : 0
  const periodWord = monthView === 'years' ? 'year' : 'month'

  const monthlyBarData = {
    labels: periods.map(([l]) => l),
    datasets: [
      {
        type: 'line',
        label: `Average per ${periodWord}`,
        data: periods.map(() => periodAvg),
        borderColor: '#64748b',
        borderWidth: 1.5,
        borderDash: [5, 4],
        pointRadius: 0,
        pointHitRadius: 0,
        fill: false,
        order: 0,
      },
      {
        label: 'Spend',
        data: periods.map(([, v]) => v),
        backgroundColor: periods.map(([, , partial]) => (partial ? shade('#f97316', 0.35) : '#f97316')),
        borderRadius: 0,
        borderSkipped: false,
        order: 1,
      },
    ],
  }
  const monthlyBarOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: {
        filter: (item) => item.dataset.type !== 'line',
        callbacks: {
          title: (items) => {
            const p = periods[items[0].dataIndex]
            return monthView === 'years' ? p[0] : `${MONTH_ABBR[parseInt(p[3].slice(5)) - 1]} ${p[3].slice(0, 4)}`
          },
          label: (c) => {
            const [, v, partial] = periods[c.dataIndex]
            return ` ${INR(v)}${partial ? ' so far' : ''}`
          },
          footer: () => (monthView === 'years' ? 'Tap to see its months' : `Average ${INR(periodAvg)}`),
        },
      },
    },
    // In the yearly view a bar opens that year's months.
    onClick: (evt, elements) => {
      if (monthView === 'years' && elements.length) setMonthView(periods[elements[0].index][3])
    },
    scales: {
      x: { ticks: { font: { size: 11, family: "Num, 'IBM Plex Sans'" }, maxRotation: 0, autoSkip: true }, grid: { display: false } },
      y: {
        beginAtZero: true,
        ticks: { maxTicksLimit: 5, callback: compactINR, font: { size: 11, family: "Num, 'IBM Plex Sans'" } },
        grid: { color: '#f1f5f9' },
      },
    },
  }

  // ── One month, day by day ─────────────────────────────────────────────
  const picked = monthChoices[monthBack]
  const daysInPicked = new Date(picked.y, picked.m + 1, 0).getDate()
  // This month runs to today; earlier ones to their last day.
  const shownDays = monthBack === 0 ? today.getDate() : daysInPicked
  const mDayKeys = Array.from({ length: shownDays }, (_, i) => `${picked.key}-${String(i + 1).padStart(2, '0')}`)
  const mDayVals = mDayKeys.map((k) => Math.round(dailyMap[k] || 0))
  const mTotal = mDayVals.reduce((s, v) => s + v, 0)
  const mActive = mDayVals.filter((v) => v > 0).length
  const monthName = (c) => new Date(c.y, c.m, 1).toLocaleString('en-IN', { month: 'long' })
  const monthLineData = {
    labels: mDayKeys.map((k) => String(parseInt(k.slice(8)))),
    datasets: [{
      label: 'Spend',
      // ₹0 days have no point; the line joins the days with spending.
      data: mDayVals.map((v) => (v > 0 ? v : null)),
      spanGaps: true,
      borderColor: '#f97316',
      borderWidth: 2,
      tension: 0,
      pointRadius: 2.5,
      pointBackgroundColor: mDayKeys.map((k) => (isWeekend(k) ? '#f97316' : '#fff')),
      pointBorderColor: '#f97316',
      pointHoverRadius: 5,
      pointHitRadius: 12,
      fill: false,
    }],
  }
  const monthLineOptions = {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: {
        displayColors: false,
        callbacks: {
          title: (items) => {
            const k = mDayKeys[items[0].dataIndex]
            return fmtDayLabel(k) + (isWeekend(k) ? ' · Weekend' : '')
          },
          label: (c) => ` ${INR(mDayVals[c.dataIndex])}`,
        },
      },
    },
    onHover: (evt, elements) => {
      const i = elements.length > 0 ? elements[0].index : null
      if (i !== hoveredMonthDay) setHoveredMonthDay(i)
    },
    scales: {
      x: {
        ticks: { font: { size: 11, family: "Num, 'IBM Plex Sans'" }, maxRotation: 0, autoSkip: true, maxTicksLimit: 8 },
        grid: { display: false },
      },
      y: {
        beginAtZero: true,
        ticks: { maxTicksLimit: 5, callback: compactINR, font: { size: 10, family: "Num, 'IBM Plex Sans'" } },
        grid: { color: '#f1f5f9' },
      },
    },
  }

  // Called as a function, not mounted as <MonthCard />, so the chart isn't
  // rebuilt every time hovering a day re-renders the panel.
  const monthCard = () => {
    if (!expenses.length) return null
    const h = hoveredMonthDay !== null && hoveredMonthDay < mDayKeys.length ? hoveredMonthDay : null
    return (
      <div className="card">
        <div className="flex items-stretch mb-4 pb-4 border-b border-amber-100">
          <div className="flex-1 pr-4">
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">
              {h === null ? `${monthName(picked)}${monthBack === 0 ? ' so far' : ''}` : fmtDayLabel(mDayKeys[h])}
            </p>
            <p className="text-2xl font-black text-gray-900 mt-1 tracking-tight">{INR(h === null ? mTotal : mDayVals[h])}</p>
            <p className="text-[11px] text-gray-400 mt-0.5">
              {h === null ? `${INR(mTotal / Math.max(shownDays, 1))} a day on average` : isWeekend(mDayKeys[h]) ? 'Weekend' : 'Weekday'}
            </p>
          </div>
          <div className="w-px bg-amber-100" />
          <div className="flex-1 pl-4">
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Days with spending</p>
            <p className="text-2xl font-black text-brand-600 mt-1 tracking-tight">{mActive} / {shownDays}</p>
            <p className="text-[11px] text-gray-400 mt-0.5">in {monthName(picked)}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h3 className="text-xs font-bold text-gray-500">Spend by day · {monthName(picked)} {picked.y}</h3>
          <div className="flex gap-1">
            {monthChoices.map((c) => (
              <Chip key={c.key} active={monthBack === c.back} onClick={() => { setMonthBack(c.back); setHoveredMonthDay(null) }}>
                {MONTH_ABBR[c.m]}
              </Chip>
            ))}
          </div>
        </div>
        <div className="relative h-56 md:h-72" onMouseLeave={() => setHoveredMonthDay(null)}>
          <Line data={monthLineData} options={monthLineOptions} />
        </div>
        <p className="text-[10px] text-gray-400 mt-2">Each point is a day with spending; days with ₹0 are skipped. Filled points are weekends. Tap one for its amount.</p>
      </div>
    )
  }

  const Chip = ({ active, onClick, children }) => (
    <button
      type="button"
      onClick={onClick}
      className={`px-2 py-0.5 text-[11px] font-bold border transition-colors ${
        active ? 'bg-brand-400 text-white border-brand-400' : 'bg-amber-50 border-amber-200 text-gray-500'
      }`}
    >
      {children}
    </button>
  )

  const DailyCard = ({ title }) => {
    const hovered = hoveredDayIdx !== null && hoveredDayIdx < dayKeys.length ? hoveredDayIdx : null
    return (
      <div className="card">
        <div className="flex items-stretch mb-4 pb-4 border-b border-amber-100">
          <div className="flex-1 pr-4">
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">
              {hovered === null ? 'Average per day' : fmtDayLabel(dayKeys[hovered])}
            </p>
            <p className="text-2xl font-black text-gray-900 mt-1 tracking-tight">
              {INR(hovered === null ? windowTotal / Math.max(windowDays, 1) : dayVals[hovered])}
            </p>
            <p className="text-[11px] text-gray-400 mt-0.5">
              {hovered === null ? `over ${windowDays} days, ₹0 days included` : isWeekend(dayKeys[hovered]) ? 'Weekend' : 'Weekday'}
            </p>
          </div>
          <div className="w-px bg-amber-100" />
          <div className="flex-1 pl-4">
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Days with spending</p>
            <p className="text-2xl font-black text-brand-600 mt-1 tracking-tight">{activeDays} / {windowDays}</p>
            <p className="text-[11px] text-gray-400 mt-0.5">{INR(windowTotal)} in total</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h3 className="text-xs font-bold text-gray-500">
            {title}{longSpan ? ` · last ${windowDays} days` : ''}
          </h3>
          {longSpan ? (
            <div className="flex gap-1">
              {[30, 90].map((n) => (
                <Chip key={n} active={dayRange === n} onClick={() => { setDayRange(n); setHoveredDayIdx(null) }}>{n}D</Chip>
              ))}
            </div>
          ) : (
            <div className="flex items-center gap-3">
              <span className="flex items-center gap-1.5 text-[10px] text-gray-400">
                <span className="w-2 h-2 rounded-full bg-green-500 inline-block" /> Weekday
              </span>
              <span className="flex items-center gap-1.5 text-[10px] text-gray-400">
                <span className="w-2 h-2 rounded-full bg-orange-500 inline-block" /> Weekend
              </span>
            </div>
          )}
        </div>
        <div className="relative h-56 md:h-72">
          <Bar data={dailyBarData} options={dailyBarOptions} />
        </div>
        {longSpan && (
          <p className="text-[10px] text-gray-400 mt-2">
            Green bars are weekdays, orange weekends. Tap a bar for its day; month and year totals are below.
          </p>
        )}
      </div>
    )
  }

  const MonthlyCard = () => {
    const manyMonths = allMonthKeys.length > RECENT_MONTHS
    return (
      <div className="card">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
          <h3 className="text-xs font-bold text-gray-500">
            {monthView === 'years' ? 'Spend by year' : monthView === 'recent' ? 'Spend by month' : `Spend by month · ${monthView}`}
          </h3>
          {manyMonths && (
            <div className="flex gap-1">
              <Chip active={monthView === 'recent'} onClick={() => setMonthView('recent')}>12 months</Chip>
              <Chip active={monthView !== 'recent'} onClick={() => setMonthView('years')}>By year</Chip>
            </div>
          )}
        </div>
        <p className="text-[11px] text-gray-400 mb-3">
          Dashed line: average per {periodWord}, {INR(periodAvg)}
          {periods.some(([, , partial]) => partial) && ` · the lighter bar is the ${periodWord} so far`}
          {monthView === 'years' && ' · tap a year for its months'}
          {monthView === 'years' && droppedYears.length > 0 &&
            ` · ${droppedYears.length > 1 ? `${droppedYears[0]}–${droppedYears[droppedYears.length - 1]} left out` : `${droppedYears[0]} left out`} (too few payments to count as a year)`}
          {monthView !== 'recent' && monthView !== 'years' && (
            <button type="button" className="ml-2 font-bold text-brand-600" onClick={() => setMonthView('years')}>← All years</button>
          )}
        </p>
        <div className="relative h-56 md:h-72">
          <Bar data={monthlyBarData} options={monthlyBarOptions} />
        </div>
      </div>
    )
  }

  // Called as a function so tapping a slice doesn't rebuild the chart.
  const categoryCard = () => {
    const sel = catSel !== null && catSel < catData.length ? catData[catSel] : null
    const pct = (v) => {
      const p = (v / catTotal) * 100
      return p >= 1 ? `${Math.round(p)}%` : '<1%'
    }
    const colour = (c, i) => (c.parts ? '#94a3b8' : PALETTE[i])
    const mName = catMonthKey ? new Date(monthChoices[catMonth].y, monthChoices[catMonth].m, 1).toLocaleString('en-IN', { month: 'long' }) : null
    // The tapped category's transactions in the month, newest first.
    const selKeys = sel ? new Set((sel.parts || [sel]).map((c) => catKey(c.category))) : null
    const txns = sel && catMonthKey
      ? catExpenses.filter((e) => selKeys.has(catKey(e.category))).sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.amount - a.amount)
      : []
    return (
      <div className="card">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
          <h3 className="text-xs font-bold text-gray-500">Spending by category{mName ? ` · ${mName}` : ''}</h3>
          {byMonth && (
            <div className="flex gap-1">
              {monthChoices.map((c) => (
                <Chip key={c.key} active={catMonth === c.back} onClick={() => { setCatMonth(c.back); setCatSel(null) }}>{MONTH_ABBR[c.m]}</Chip>
              ))}
              <Chip active={catMonth === 'all'} onClick={() => { setCatMonth('all'); setCatSel(null) }}>All</Chip>
            </div>
          )}
        </div>
        {catData.length === 0 ? (
          <p className="text-xs text-gray-400 text-center py-8">No spending in {mName || 'this period'}</p>
        ) : (<>
        <p className="text-[11px] mb-2 min-h-[1rem]">
          {sel
            ? <><span className="font-bold text-gray-900">{sel.category}</span> <span className="text-gray-500">· {INR(sel.total)} · {pct(sel.total)} of {INR(catTotal)}</span>
                {sel.parts && <span className="block text-gray-500">{sel.parts.map((p) => `${p.category} ${INR(p.total)}`).join(' · ')}</span>}</>
            : <span className="text-gray-400">{INR(catTotal)} in all · tap a slice or a category{catMonthKey ? ' to see its transactions' : ' to focus it'}</span>}
        </p>
        <div className="w-60 h-60 md:w-72 md:h-72 mx-auto">
          <Pie data={catChartData} options={pieOptions} />
        </div>
        <ul className="mt-3 grid grid-cols-2 gap-x-2 gap-y-0.5">
          {catData.map((c, i) => (
            <li key={c.category} className={c.parts ? 'col-span-2' : ''}>
              <button type="button" onClick={() => pickCat(i)}
                className={`w-full flex items-start gap-1.5 px-1.5 py-1 text-left transition-opacity ${catSel === i ? 'bg-amber-50 outline outline-1 outline-amber-300' : ''} ${catSel !== null && catSel !== i ? 'opacity-40' : ''}`}>
                <span className="w-2 h-2 flex-shrink-0 mt-1.5" style={{ background: colour(c, i) }} />
                <span className="flex-1 min-w-0">
                  <span className={`block text-[11px] truncate leading-tight ${catSel === i ? 'font-bold text-gray-900' : 'text-gray-600'}`}>
                    {c.category}{c.parts && <span className="text-gray-400"> · each under 5%</span>}
                  </span>
                  {c.parts && (
                    <span className="block text-[10px] text-gray-500 leading-snug mt-0.5">
                      {c.parts.map((p) => `${p.category} ${INR(p.total)}`).join(' · ')}
                    </span>
                  )}
                </span>
                <span className="text-[11px] font-black flex-shrink-0">{INR(c.total)}</span>
              </button>
            </li>
          ))}
        </ul>
        {sel && catMonthKey && (
          <div className="mt-3 pt-3 border-t border-amber-100">
            <p className="text-[11px] font-bold text-gray-700 mb-1.5">
              {sel.category} in {mName} · {txns.length} transaction{txns.length === 1 ? '' : 's'}
            </p>
            <table className="w-full text-[11px]">
              <thead>
                <tr className="text-[10px] uppercase tracking-wider text-gray-400 border-b border-gray-200">
                  <th className="text-left font-bold py-1 pr-2">Date</th>
                  <th className="text-left font-bold py-1 pr-2">What</th>
                  <th className="text-right font-bold py-1">Amount</th>
                </tr>
              </thead>
              <tbody>
                {txns.map((e, i) => (
                  <tr key={e.id ?? i} className="border-b border-gray-100 align-top">
                    <td className="py-1.5 pr-2 whitespace-nowrap text-gray-500 tabular-nums">{e.date ? fmtDayLabel(e.date.slice(0, 10)) : '—'}</td>
                    <td className="py-1.5 pr-2">
                      <span className="block text-gray-800 leading-tight">{e.title || e.category || 'Expense'}</span>
                      <span className="block text-[10px] text-gray-400 leading-tight">
                        {[sel.parts && e.category, e.paid_by && `${dn(e.paid_by)} paid`, e.group].filter(Boolean).join(' · ')}
                      </span>
                    </td>
                    <td className="py-1.5 text-right font-bold tabular-nums whitespace-nowrap">{INR(e.amount)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td className="pt-1.5 font-bold text-gray-700" colSpan={2}>Total</td>
                  <td className="pt-1.5 text-right font-black tabular-nums">{INR(txns.reduce((s, e) => s + e.amount, 0))}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        {sel && !catMonthKey && byMonth && (
          <p className="mt-2 text-[10px] text-gray-400">Pick a month to see this category's transactions.</p>
        )}
        </>)}
      </div>
    )
  }

  // More than one calendar month of data - a master group's combined
  // history, most often - reads far better as a month-on-month bar chart
  // than a daily line stretched thin across mostly-empty gaps. A single
  // month's worth (one trip, one personal-tracker month) stays daily,
  // where day-to-day is still the useful resolution.
  const hasMultipleMonths = allMonthKeys.length > 1

  return (
    <div className="px-5 space-y-4 mt-2">
      {monthCard()}
      {isSolo ? (
        <>
          {dailyEntries.length > 0 ? (
            <DailyCard title="Daily Spend" />
          ) : (
            <p className="text-xs text-gray-400 text-center py-6">No dated expenses yet</p>
          )}
          {hasMultipleMonths && <MonthlyCard />}
          {(catData.length > 0 || byMonth) && categoryCard()}
        </>
      ) : (
        <>
          <div className="flex gap-2">
            {[['member','By Person'],['category','By Category']].map(([v, label]) => (
              <button
                key={v}
                onClick={() => setChartView(v)}
                className={`px-3 py-1.5 text-xs font-bold transition-colors border ${
                  chartView === v
                    ? 'bg-brand-400 text-white border-brand-400'
                    : 'bg-amber-50 border-amber-200 text-gray-500'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {chartView === 'member' && (
            <>
              <div className="card">
                <h3 className="text-xs font-bold text-gray-500 mb-3">Who paid how much?</h3>
                <Bar data={memberChartData} options={hBarOptions} />
                {/* paid at the till vs. in the end: shares settled since move the money */}
                {stats.by_member?.some((x) => x.paid_upfront != null && Math.abs(x.paid_upfront - x.total_paid) >= 1) && (
                  <div className="mt-3 pt-2 border-t border-amber-100 space-y-1">
                    {stats.by_member.map((x) => {
                      const diff = Math.round(x.total_paid - (x.paid_upfront ?? x.total_paid))
                      return (
                        <p key={x.member} className="text-[11px] text-gray-500 flex gap-2">
                          <span className="font-bold text-gray-800 flex-1 min-w-0 truncate">{dn(x.member, stats.by_member.map((y) => y.member))}</span>
                          <span className="tabular-nums">
                            {INR(x.paid_upfront ?? 0)} paid at the time
                            {diff !== 0 && <> {diff > 0 ? '+' : '−'} {INR(Math.abs(diff))} {diff > 0 ? 'settled to others' : 'settled back to them'}</>}
                          </span>
                        </p>
                      )
                    })}
                    <p className="text-[10px] text-gray-400">The bars are what each paid in the end, after shares were settled.</p>
                  </div>
                )}
              </div>
              {hasMultipleMonths && <MonthlyCard />}
            </>
          )}

          {chartView === 'category' && (
            <>
              {(catData.length > 0 || byMonth) && categoryCard()}
              {dailyEntries.length > 0 && <DailyCard title="Spend" />}
            </>
          )}
        </>
      )}

    </div>
  )
}
