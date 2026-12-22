import { useEffect, useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
export default function Inbox({ user }) {
  const [notices, set] = useState([])
  const [verified, update] = useState(false)
  const [code, enter] = useState('')
  useEffect(() => {
    axios
      .get('/api/support/inbox')
      .then((r) => set(r.data))
      .catch(() => toast.error('Updates unavailable'))
  }, [])
  async function verify(send) {
    try {
      await axios.post('/api/auth/' + (send ? 'email-code' : 'verify-email'), {
        code,
      })
      if (!send) {update(true);window.location.reload()}
      toast.success(
        send ? 'Check your inbox for the six-digit code' : 'Email verified',
      )
    } catch (e) {
      toast.error(e.response?.data?.message || 'Verification unavailable')
    }
  }
  return (
    <div className="mb-6 space-y-4">
      {!verified && !user?.emailVerifiedAt && (
        <div className="flex flex-wrap gap-3 items-center">
          <button className="btn-outline" onClick={() => verify(true)}>
            Send email code
          </button>
          <input
            className="input-field max-w-xs"
            inputMode="numeric"
            placeholder="Six-digit email code"
            value={code}
            onChange={(e) => enter(e.target.value)}
          />
          <button className="btn-primary" onClick={() => verify(false)}>
            Verify email
          </button>
        </div>
      )}
      <details>
        <summary>Rental updates ({notices.length})</summary>
        {notices.map((n) => (
          <p className="my-2" key={n._id}>
            {n.message} · {new Date(n.createdAt).toLocaleString()}
          </p>
        ))}
      </details>
    </div>
  )
}
