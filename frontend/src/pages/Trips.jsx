import { useNavigate } from 'react-router-dom'
import { listMyTrips, createMyTrip, getMyTrip, deleteMyTrip } from '../api'
import TripPlanner from '../components/TripPlanner'
import { useUser } from '../UserContext'
import { dn } from '../utils/displayName'

// Your own plans (backend routers/trips.py) - the same planner as a discussion's Plan tab
const API = { list: listMyTrips, create: createMyTrip, get: getMyTrip, remove: deleteMyTrip }

/**
 * /trips - Plan a trip from Home: the AI trip planner on its own, not in a
 * discussion. Only your plans are listed; a trip someone planned lately is
 * answered from that plan at once (the server reuses it).
 */
export default function Trips() {
  const nav = useNavigate()
  const user = useUser()
  return (
    <div className="pb-24 md:pb-8">
      <div className="px-5 pt-10 md:pt-6 pb-4 bg-cream border-b border-amber-100/60">
        <button onClick={() => nav('/')} className="text-xs font-bold text-gray-400 mb-2">← Home</button>
        <h1 className="text-xl font-black tracking-tight">Plan a trip</h1>
        <p className="text-xs text-gray-400 mt-1">Where, when, how many and the budget - fares, stays, weather and a day-by-day plan with the cost</p>
      </div>
      <div className="md:px-1">
        <TripPlanner d={{ id: 'mine', me: user?.name }} name={dn} api={API} />
      </div>
    </div>
  )
}
