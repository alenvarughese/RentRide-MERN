import { useState } from 'react'
import VehicleCard from './vehicles/VehicleCard'
import toast from 'react-hot-toast'
const key = 'rentride_saved_fleet'
export default function FleetGrid({ vehicles, query }) {
  const [saved, save] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(key)) || []
    } catch {
      return []
    }
  })
  const [only, toggle] = useState(false)
  const [ids, compare] = useState([])
  const chosen = vehicles.filter((v) => ids.includes(v._id))
  const shown = vehicles.filter((v) => !only || saved.includes(v._id))
  const switchId = (list, id) =>
    list.includes(id) ? list.filter((x) => x !== id) : list.concat(id)
  function favorite(id) {
    const next = switchId(saved, id)
    save(next)
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      toast.error('Could not save on this device')
    }
  }
  return (
    <section>
      <button
        className="btn-outline mb-4"
        aria-pressed={only}
        onClick={() => toggle(!only)}
      >
        {only
          ? 'Show full fleet'
          : 'Saved on this device (' + saved.length + ')'}
      </button>
      {chosen.length > 0 && (
        <div className="overflow-x-auto mb-6">
          <table className="text-left w-full text-dark-200">
            <caption>Compare up to three vehicles</caption>
            <thead>
              <tr>
                {['Vehicle', 'Day', 'Hour', 'Seats', 'Fuel', 'City'].map(
                  (x) => (
                    <th className="p-2" key={x}>
                      {x}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {chosen.map((v) => (
                <tr key={v._id}>
                  {[
                    v.name,
                    '₹' + v.pricePerDay,
                    '₹' + v.pricePerHour,
                    v.seats,
                    v.fuelType,
                    v.location,
                  ].map((x, i) => (
                    <td key={i} className="p-2">
                      {x}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <button onClick={() => compare([])}>Clear comparison</button>
        </div>
      )}
      {!shown.length && <p>No saved vehicles match these filters.</p>}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
        {shown.map((vehicle) => (
          <article key={vehicle._id} className="min-w-0">
            <VehicleCard query={query} vehicle={vehicle} />
            <div className="flex justify-between text-sm p-3 bg-dark-900">
              <button
                className="text-brand-400"
                aria-pressed={saved.includes(vehicle._id)}
                onClick={() => favorite(vehicle._id)}
              >
                {saved.includes(vehicle._id) ? '♥ Saved' : '♡ Save'}
              </button>
              <label>
                <input
                  type="checkbox"
                  disabled={ids.length >= 3 && !ids.includes(vehicle._id)}
                  checked={ids.includes(vehicle._id)}
                  onChange={() => compare(switchId(ids, vehicle._id))}
                />{' '}
                Compare
              </label>
            </div>
          </article>
        ))}
      </div>
    </section>
  )
}
