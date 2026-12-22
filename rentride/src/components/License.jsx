import { useEffect, useState } from 'react'
import axios from 'axios'
export default function License({ id, version }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    let active = true,
      src
    setUrl('')
    axios
      .get('/api/users/' + id + '/license', { responseType: 'blob' })
      .then(({ data }) => {
        if (active) {
          src = URL.createObjectURL(data)
          setUrl(src)
        }
      })
      .catch(() => {})
    return () => {
      active = false
      if (src) URL.revokeObjectURL(src)
    }
  }, [id, version])
  return url ? (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="block w-full h-full"
    >
      <img
        src={url}
        alt="View driving licence"
        className="w-full h-full object-contain"
      />
    </a>
  ) : (
    <span>Private preview unavailable. Re-upload if needed.</span>
  )
}
