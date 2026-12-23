import { useState, useEffect } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
const ticketStatusStyle = {
  open: 'text-amber-400 bg-amber-500/10 border-amber-500/30',
  'in progress': 'text-blue-400 bg-blue-500/10 border-blue-500/30',
  resolved: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30',
}

const refundStatusStyle = {
  succeeded: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30',
  queued: 'text-amber-400 bg-amber-500/10 border-amber-500/30',
  pending: 'text-blue-400 bg-blue-500/10 border-blue-500/30',
  failed: 'text-red-400 bg-red-500/10 border-red-500/30',
  'manual-review': 'text-orange-400 bg-orange-500/10 border-orange-500/30',
}

export function Operations() {
  const [data, set] = useState(null)
  const [error, setError] = useState(false)
  const load = () => {
    setError(false)
    axios
      .get('/api/support')
      .then((r) => set(r.data))
      .catch(() => {
        setError(true)
        toast.error('Unable to load operations')
      })
  }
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
      toast.success('Ticket updated')
      await load()
    } catch {
      toast.error('Update failed. Check email configuration.')
    }
  }
  if (!data)
    return (
      <div className="bg-dark-900 border border-dark-800 p-8 text-center">
        {error ? (
          <button className="btn-outline text-xs py-2 px-5" onClick={load}>
            Reload operations
          </button>
        ) : (
          <p className="text-dark-400 font-heading text-xs tracking-widest uppercase">
            Loading support &amp; refunds...
          </p>
        )}
      </div>
    )

  const tickets = data.tickets || []
  const refunds = data.refunds || []
  const audit = (data.audit || []).filter(
    (a) => !String(a.action || '').includes('/vehicles/refresh-status'),
  )

  return (
    <div className="space-y-10 pb-12 min-w-0">
      {/* Support Tickets */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <h2 className="font-display text-3xl sm:text-4xl text-white tracking-tight">
            SUPPORT TICKETS
          </h2>
          <span className="text-xs font-heading uppercase tracking-widest text-dark-400 border border-dark-800 bg-dark-900 px-3 py-1">
            {tickets.length} Total
          </span>
        </div>

        {tickets.length === 0 ? (
          <div className="bg-dark-900 border border-dark-800 border-dashed p-10 text-center">
            <p className="font-heading text-xs tracking-[0.2em] uppercase text-dark-500">
              No support tickets yet.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {tickets.map((t) => (
              <div
                key={t._id}
                className="bg-dark-900 border border-dark-800 hover:border-brand-500/30 transition-colors p-5 sm:p-6 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="font-heading text-lg text-white tracking-wide break-words">
                      {t.subject}
                    </h3>
                    <p className="text-dark-400 text-xs font-body break-all mt-0.5">
                      {t.name} · {t.email}
                      {t.createdAt && (
                        <> · {new Date(t.createdAt).toLocaleString('en-IN')}</>
                      )}
                    </p>
                  </div>
                  <span
                    className={`px-2.5 py-1 text-[10px] font-heading uppercase tracking-widest border flex-shrink-0 ${
                      ticketStatusStyle[t.status] ||
                      'text-dark-300 bg-dark-800 border-dark-700'
                    }`}
                  >
                    {t.status}
                  </span>
                </div>

                <p className="text-dark-200 text-sm font-body leading-relaxed whitespace-pre-wrap break-words">
                  {t.message}
                </p>

                {t.reply && (
                  <div className="bg-dark-950 border-l-2 border-brand-500 px-4 py-3 text-xs text-dark-300">
                    <span className="font-heading uppercase tracking-widest text-brand-400 block mb-1">
                      Admin Reply
                    </span>
                    <span className="whitespace-pre-wrap break-words">
                      {t.reply}
                    </span>
                  </div>
                )}

                <div className="flex flex-wrap gap-2 pt-2 border-t border-dark-800">
                  {['open', 'in progress', 'resolved'].map((s) => (
                    <button
                      key={s}
                      disabled={t.status === s}
                      className={`border px-3.5 py-1.5 font-heading text-[11px] uppercase tracking-widest transition-colors ${
                        t.status === s
                          ? 'border-dark-800 text-dark-600 cursor-default'
                          : 'border-brand-500/40 text-brand-400 hover:bg-brand-500 hover:text-white'
                      }`}
                      onClick={() => update(t, s)}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Refunds */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <h2 className="font-display text-3xl sm:text-4xl text-white tracking-tight">
            REFUNDS
          </h2>
          <span className="text-xs font-heading uppercase tracking-widest text-dark-400 border border-dark-800 bg-dark-900 px-3 py-1">
            {refunds.length} Total
          </span>
        </div>

        {refunds.length === 0 ? (
          <div className="bg-dark-900 border border-dark-800 border-dashed p-10 text-center">
            <p className="font-heading text-xs tracking-[0.2em] uppercase text-dark-500">
              No refunds recorded yet.
            </p>
          </div>
        ) : (
          <div className="bg-dark-900 border border-dark-800 overflow-x-auto shadow-2xl">
            <table className="w-full min-w-[680px] text-left border-collapse">
              <thead>
                <tr className="border-b border-dark-800 bg-dark-950/50">
                  <th className="p-4 sm:p-5 font-heading text-xs tracking-widest uppercase text-dark-400">
                    Booking Ref
                  </th>
                  <th className="p-4 sm:p-5 font-heading text-xs tracking-widest uppercase text-dark-400">
                    Type
                  </th>
                  <th className="p-4 sm:p-5 font-heading text-xs tracking-widest uppercase text-dark-400">
                    Amount
                  </th>
                  <th className="p-4 sm:p-5 font-heading text-xs tracking-widest uppercase text-dark-400">
                    Status
                  </th>
                  <th className="p-4 sm:p-5 font-heading text-xs tracking-widest uppercase text-dark-400">
                    Stripe Refund ID
                  </th>
                </tr>
              </thead>
              <tbody>
                {refunds.map((r) => (
                  <tr
                    key={r._id}
                    className="border-b border-dark-800/50 last:border-0 hover:bg-dark-800/40 transition-colors"
                  >
                    <td className="p-4 sm:p-5 text-dark-300 font-mono text-xs">
                      {String(r.booking).slice(-8)}
                    </td>
                    <td className="p-4 sm:p-5 text-white font-heading text-xs uppercase tracking-wider">
                      {r.kind}
                    </td>
                    <td className="p-4 sm:p-5 font-display text-xl text-brand-400">
                      ₹{Number(r.amount || 0).toLocaleString('en-IN')}
                    </td>
                    <td className="p-4 sm:p-5">
                      <span
                        className={`px-2.5 py-1 text-[10px] font-heading uppercase tracking-widest border ${
                          refundStatusStyle[r.status] ||
                          'text-dark-300 bg-dark-800 border-dark-700'
                        }`}
                      >
                        {r.status}
                      </span>
                    </td>
                    <td className="p-4 sm:p-5 text-dark-400 font-mono text-xs break-all">
                      {r.providerId || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Collapsible Recent Activity (noisy refresh-status filtered out) */}
      <details className="bg-dark-900 border border-dark-800 group">
        <summary className="px-5 sm:px-6 py-4 cursor-pointer select-none flex items-center justify-between gap-4 font-heading text-xs uppercase tracking-widest text-dark-400 hover:text-white transition-colors">
          <span>Recent Activity Log ({audit.length})</span>
          <span className="text-[10px] text-dark-500 group-open:rotate-180 transition-transform">
            ▼
          </span>
        </summary>
        <div className="border-t border-dark-800 divide-y divide-dark-800/60 max-h-96 overflow-y-auto">
          {audit.length === 0 ? (
            <p className="p-6 text-center text-dark-500 text-xs font-heading uppercase tracking-widest">
              No activity recorded.
            </p>
          ) : (
            audit.map((a) => (
              <div
                key={a._id}
                className="px-5 sm:px-6 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs"
              >
                <div className="min-w-0 break-words">
                  <span className="text-white font-heading uppercase tracking-wider mr-2">
                    {a.action}
                  </span>
                  {a.current && (
                    <span className="text-brand-400 mr-2">→ {a.current}</span>
                  )}
                  {a.reason && (
                    <span className="text-dark-400">({a.reason})</span>
                  )}
                </div>
                <span className="text-dark-500 flex-shrink-0">
                  {new Date(a.createdAt).toLocaleString('en-IN')}
                </span>
              </div>
            ))
          )}
        </div>
      </details>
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
