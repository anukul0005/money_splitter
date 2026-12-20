import { useEffect, useState } from 'react'
import GroupsTable from '../components/GroupsTable'
import { nameDate } from '../utils/nameDate'
import { day, isSetOff, paymentTitle } from '../utils/paymentTitle'
import { useParams, useNavigate, useSearchParams } from 'react-router-dom'
import { getGroups, getFriends, paymentsBetween } from '../api'
import RecordPaymentModal from '../components/RecordPaymentModal'
import LoadingSpinner from '../components/LoadingSpinner'
import { useUser } from '../UserContext'
import { isSettled } from '../utils/money'
import { dn, dnList } from '../utils/displayName'

const INR = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`

/** A payment can be corrected from here for a month after it was recorded. */
function editable(p) {
  const d = new Date(p.recorded_at || p.date || '')
  if (Number.isNaN(d.getTime())) return false
  d.setMonth(d.getMonth() + 1)
  return d > new Date()
}

export default function FriendDetail() {
  const { name: rawName } = useParams()
  const friendName = decodeURIComponent(rawName)
  const nav = useNavigate()
  const user = useUser()
  // ?payment=12 - from Balances: that payment is scrolled to, its groups marked
  const [params] = useSearchParams()

  const [groups,  setGroups]  = useState([])
  const [net,     setNet]     = useState(0)
  // group_id -> what that group's expenses came to with this friend, and when it began
  const [byGroup, setByGroup] = useState({})
  const [payments, setPayments] = useState(null)       // null: not in yet, or couldn't be read
  const [payOpen, setPayOpen]   = useState(false)
  const [editingPayment, setEditingPayment] = useState(null)
  const [loading, setLoading] = useState(true)

  const load = () => {
    setLoading(true)
    Promise.all([
      getGroups(),
      user?.name ? getFriends(user.name) : Promise.resolve({ data: [] }),
    ])
      .then(([g, f]) => {
        setGroups(g.data)
        const match = f.data.find((x) => x.name.toLowerCase() === friendName.toLowerCase())
        setNet(match?.net ?? 0)
        setByGroup(
          Object.fromEntries((match?.groups ?? []).map((x) => [x.group_id, x]))
        )
      })
      .finally(() => setLoading(false))
    if (user?.name) {
      paymentsBetween(user.name, friendName)
        .then((r) => setPayments(r.data))
        .catch(() => setPayments(null))
    }
  }

  useEffect(() => { load() }, [friendName, user?.name])

  if (loading) return <LoadingSpinner />

  const shared = groups.filter((g) =>
    (g.member_names ?? []).some((n) => n.toLowerCase() === user?.name?.toLowerCase()) &&
    (g.member_names ?? []).some((n) => n.toLowerCase() === friendName.toLowerCase())
  )

  // One statement, oldest first: each group at what its expenses came to
  // between the two, on its day, and each payment for the part of it that
  // went on groups. + they owe me, − I owe them.
  const is = (a, b) => (a || '').trim().toLowerCase() === (b || '').trim().toLowerCase()
  const name = dn(friendName)
  const focus = (payments || []).find((p) => String(p.id) === params.get('payment'))
  const did = {}                                  // group_id -> what the payment arrived at did there
  for (const x of focus?.paid_for || []) {
    if (x.kind === 'group') did[x.id] = (did[x.id] || 0) + (x.set_off ? -x.amount : x.amount)
  }
  const rows = [
    ...shared.map((g) => {
      const named = nameDate(g.name)
      return {
        key: `g${g.id}`, order: 0, amt: byGroup[g.id]?.net ?? 0,
        at: named || (byGroup[g.id]?.since || g.last_activity || '').slice(0, 10),
        label: named ? null : g.name,
        small: `${INR(g.total_amount)} spent · ${dnList(g.member_names.filter((n) => !is(n, user?.name))).join(', ')}`,
        mark: did[g.id] == null ? null : did[g.id] < 0 ? `${INR(-did[g.id])} the other way, set off` : `${INR(did[g.id])} settled by this payment`,
        onClick: () => nav(`/groups/${g.id}`),
      }
    }),
    ...(payments || []).filter((p) => p.amount >= 0.5).map((p) => {
      const mine = is(p.from_member, user?.name)
      const between = mine || is(p.to_member, user?.name)
      const part = p.in_groups ?? p.amount
      const all = Math.abs(Math.abs(part) - p.amount) < 1
      return {
        key: `p${p.id}`, order: 1, pay: true, focus: p === focus, at: (p.date || p.recorded_at || '').slice(0, 10),
        amt: between ? (mine ? part : -part) : null,
        label: between ? paymentTitle(p, name, mine) : `${dn(p.from_member)} paid ${dn(p.to_member)} ${INR(p.amount)}`,
        small: !between ? p.group_name : all || isSetOff(p) ? null
          : Math.abs(part) < 0.5 ? 'all of it on loans & bills'
          : part < 0 || part > p.amount ? `${INR(Math.abs(part))} settled in groups, with loans or bills set off` : `${INR(Math.abs(part))} on groups, the rest on loans & bills`,
        pencil: editable(p), onClick: editable(p) ? () => setEditingPayment(p) : undefined,
      }
    }),
  ].sort((a, b) => a.at.localeCompare(b.at) || a.order - b.order)

  const settled = isSettled(net)
  const owes = net < 0

  return (
    <div className="pb-24 md:pb-8">
      <div className="px-5 pt-10 md:pt-6 pb-4 bg-cream sticky top-0 z-10 border-b border-amber-100/60">
        <div className="flex items-start justify-between gap-3">
          <button onClick={() => nav(-1)} className="text-xs font-bold text-gray-400 mb-2">← Back</button>
          <button
            onClick={() => setPayOpen(true)}
            className="flex-shrink-0 flex items-center gap-1.5 bg-brand-400 hover:bg-brand-500 text-white rounded-md px-3 py-1.5 text-xs font-bold active:scale-95 transition-all shadow-sm"
          >
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 9v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            Record
          </button>
        </div>
        <h1 className="text-xl font-black tracking-tight">{name}</h1>
        <p className={`text-sm font-bold mt-1 ${settled ? 'text-gray-400' : owes ? 'text-red-500' : 'text-green-600'}`}>
          {settled ? 'Settled up' : owes ? `You owe ${INR(Math.abs(net))}` : `Owes you ${INR(net)}`}
        </p>
        <p className="text-xs text-gray-400 mt-0.5">in {shared.length} shared group{shared.length !== 1 ? 's' : ''}</p>
      </div>

      <div className="px-5 mt-4 space-y-3">
        <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Groups, from the start</p>
        {focus && (
          <p className="text-xs text-gray-600">
            The {INR(focus.amount)} of {day(focus.date || focus.recorded_at)} is outlined in green.
            {Object.keys(did).length > 0 && ' The groups it settled are in yellow, with how much.'}
          </p>
        )}
        {rows.length > 0 ? <GroupsTable rows={rows} now={payments ? net : null} name={name} /> : (
          <div className="text-center py-16 text-gray-400">
            <p className="text-sm">No shared groups</p>
          </div>
        )}
      </div>

      {payOpen && (
        <RecordPaymentModal
          prefillFriend={friendName}
          onClose={() => setPayOpen(false)}
          onSaved={load}
        />
      )}

      {editingPayment && (
        <RecordPaymentModal
          payment={editingPayment}
          onClose={() => setEditingPayment(null)}
          onSaved={load}
        />
      )}
    </div>
  )
}
