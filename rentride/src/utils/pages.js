import axios from 'axios'
export async function allPages(url, key, params = {}) {
  const rows = []
  let page = 1
  while (true) {
    const { data } = await axios.get(url, {
      params: { ...params, page, limit: 50 },
    })
    rows.push(...data[key])
    if (!data[key].length || rows.length >= data.total)
      return { data: { [key]: rows } }
    page++
  }
}
