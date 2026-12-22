import { useState, useEffect } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
export function Operations() {
  const [data, set] = useState(null)
  const load = () =>
    axios
      .get('/api/support')
      .then((r) => set(r.data))
      .catch(() => toast.error('Unable to load operations'))
  useEffect(() => {
    load()
  }, [])
  async function update(t, status) {
    const reply = prompt(
      'Optional response by email. Leave blank to update status only.',
    )
    if (reply === null) return
    try {
      await axios.patch('/api/support/' + t._id, { status, reply })
      await load()
    } catch {
      toast.error('Update failed. Check email configuration.')
    }
  }
  if (!data) return <button onClick={load}>Reload operations</button>
  return (
    <div className="space-y-5 break-words">
      <h2 className="font-display text-3xl">Support tickets</h2>
      {data.tickets.map((t) => (
        <div key={t._id} className="p-4 border border-dark-700">
          <strong>
            {t.subject} · {t.status}
          </strong>
          <p>
            {t.name} · {t.email} · {t._id}
          </p>
          <p>{t.message}</p>
          <p>{t.reply}</p>
          <div className="flex flex-wrap gap-2 mt-3">
          {['open', 'in progress', 'resolved'].map((s) => (
            <button
              key={s}
              className="btn-outline text-xs py-1.5 px-4"
              onClick={() => update(t, s)}
            >
              {s}
            </button>
          ))}
          </div>
        </div>
      ))}
      <h2 className="font-display text-3xl">Refunds</h2>
      {data.refunds.map((r) => (
        <p key={r._id}>
          {r.booking} · {r.kind} · ₹{r.amount} · {r.status} · {r.providerId}
        </p>
      ))}
      <h2 className="font-display text-3xl">Recent activity</h2>
      {data.audit.map((a) => (
        <p key={a._id}>
          {new Date(a.createdAt).toLocaleString()} · {a.actor || 'System'} ·{' '}
          {a.action} {a.entity} {a.previous} → {a.current} {a.reason}
        </p>
      ))}
    </div>
  )
}
export const actions = {
  held: ['cancelled'],
  pending: ['confirmed', 'cancelled'],
  confirmed: ['active', 'cancelled', 'no-show'],
  active: ['returned', 'overdue'],
  overdue: ['returned'],
  returned: ['inspection'],
  inspection: ['completed'],
}
export function details(status) {
  const body = { status }
  if (status === 'active') {
    body.code = prompt('Enter the pickup code provided by the customer')
    if (!body.code) return
  }
  if (['active', 'returned'].includes(status)) {
    const km = prompt('Odometer (km)'),
      fuel = prompt('Fuel or charge (%)')
    if (!km?.trim() || !fuel?.trim()) return
    body.odometer = Number(km)
    body.fuel = Number(fuel)
  }
  if (status === 'completed') {
    const value = prompt('Deposit deduction in rupees', '0')
    if (!value?.trim()) return
    body.deduction = Number(value)
  }
  if (body.deduction || ['cancelled', 'no-show'].includes(status)) {
    body.reason = prompt('Record the reason')
    if (!body.reason?.trim()) return
  }
  return confirm('Change booking to ' + status + '?') ? body : null
}
export function download(rows) {
  const cells = rows.map((b) => [
    b.bookingId,
    b.status,
    b.paymentStatus,
    b.pickupDate,
    b.returnDate,
    b.totalAmount,
    b.deposit,
    b.deduction || 0,
  ])
  const csv = [
    [
      'Booking',
      'Status',
      'Payment',
      'Pickup',
      'Return',
      'Original INR',
      'Deposit',
      'Retained',
    ],
    ...cells,
  ]
    .map((r) => r.join(','))
    .join('\n')
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
  link.download = 'bookings.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
