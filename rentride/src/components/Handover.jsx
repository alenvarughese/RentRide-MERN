import { useState, useEffect } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
const fail = (e) => toast.error(e.response?.data?.message || 'Operation failed')
export function Extend({ booking }) {
  const [until, set] = useState('')
  async function extend() {
    try {
      const [returnDate, returnTime] = until.split('T')
      const request = { extend: booking._id, returnDate, returnTime }
      const { data } = await axios.post('/api/payments/quote', request)
      if (
        !confirm(
          'Extend until ' +
            until.replace('T', ' ') +
            ' IST for ₹' +
            data.totalAmount +
            ' including extras and tax? No additional deposit.',
        )
      )
        return
      const result = await axios.post('/api/payments/create-checkout-session', {
        ...request,
        expectedTotal: data.totalAmount,
      })
      window.location.assign(result.data.url)
    } catch (e) {
      fail(e)
    }
  }
  return (
    <details>
      <summary>Extend rental</summary>
      <label>
        New return · IST (at least 4 extra hours)
        <input
          className="input-field"
          type="datetime-local"
          value={until}
          onChange={(e) => set(e.target.value)}
        />
      </label>
      <button className="btn-outline" onClick={extend}>
        Check extension price
      </button>
    </details>
  )
}
export function Photos({ booking, admin }) {
  const [files, set] = useState([]),
    [url, show] = useState('')
  const path = '/api/operations/' + booking._id + '/photos'
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url)
    },
    [url],
  )
  async function load() {
    try {
      set((await axios.get(path)).data)
    } catch (e) {
      fail(e)
    }
  }
  async function upload(file) {
    if (!file) return
    const form = new FormData()
    form.append('photo', file)
    try {
      await axios.post(path, form)
      await load()
      toast.success('Inspection photo saved')
    } catch (e) {
      fail(e)
    }
  }
  async function view(id) {
    try {
      show(
        URL.createObjectURL(
          (await axios.get(path + '/' + id, { responseType: 'blob' })).data,
        ),
      )
    } catch (e) {
      fail(e)
    }
  }
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open) load()
      }}
      className="py-2 text-sm"
    >
      <summary>Handover photos</summary>
      {admin &&
        ['confirmed', 'active', 'overdue', 'returned', 'inspection'].includes(
          booking.status,
        ) && (
          <input
            className="block max-w-full"
            type="file"
            accept="image/jpeg,image/png"
            onChange={(e) => upload(e.target.files[0])}
          />
        )}
      {files.map((f) => (
        <button
          className="block text-brand-400"
          key={f._id}
          onClick={() => view(f._id)}
        >
          {f.phase} · {new Date(f.createdAt).toLocaleString()}
        </button>
      ))}
      {url && (
        <img
          className="max-h-60 object-contain"
          alt="Vehicle condition"
          src={url}
        />
      )}
    </details>
  )
}
export function Maintenance({ fleet }) {
  const [windows, set] = useState([])
  const path = '/api/operations/maintenance'
  const load = () =>
    axios
      .get(path)
      .then((r) => set(r.data))
      .catch(fail)
  useEffect(() => {
    load()
  }, [])
  async function add(e) {
    e.preventDefault()
    const form = e.currentTarget
    try {
      await axios.post(path, Object.fromEntries(new FormData(form)))
      form.reset()
      load()
    } catch (e) {
      fail(e)
    }
  }
  return (
    <details className="mb-5">
      <summary>Maintenance calendar · IST</summary>
      <form onSubmit={add} className="grid sm:grid-cols-2 gap-3 py-4">
        <select required name="vehicle" className="input-field">
          <option value="">Choose vehicle</option>
          {fleet.map((v) => (
            <option key={v._id} value={v._id}>
              {v.name} · {v.plateNumber || v._id.slice(-5)}
            </option>
          ))}
        </select>
        <input
          required
          className="input-field"
          placeholder="Reason"
          name="reason"
        />
        <label>
          Start
          <input
            className="input-field"
            type="datetime-local"
            required
            name="from"
          />
        </label>
        <label>
          End
          <input
            className="input-field"
            type="datetime-local"
            required
            name="to"
          />
        </label>
        <button className="btn-primary">Schedule service</button>
      </form>
      {windows.map((w) => (
        <p key={w._id}>
          {fleet.find((v) => v._id === w.vehicle)?.name} · {w.reason} ·{' '}
          {[w.start, w.end]
            .map((d) =>
              new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
            )
            .join(' – ')}{' '}
          <button
            className="text-brand-400"
            onClick={() => {
              if (confirm('Remove this maintenance window?'))
                axios
                  .delete(path + '/' + w._id)
                  .then(load)
                  .catch(fail)
            }}
          >
            Remove
          </button>
        </p>
      ))}
    </details>
  )
}
