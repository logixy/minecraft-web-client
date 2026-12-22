// Scoped to PlayerListOverlay. Only mounted rows request skins; keep thumbnails,
// not the decoded HD skin images, across repeated openings of the overlay.
const tabFaces = new Map()
const tabQueue = new Map()
let tabLoading = 0

function tabPortrait (skin) {
  const size = skin.naturalWidth / 8
  if (!Number.isInteger(size) || size < 8 ||
      ![size * 4, size * 8].includes(skin.naturalHeight)) throw Error('Invalid skin')
  const face = document.createElement('canvas')
  const side = face.width = face.height = Math.min(32, size)
  const ctx = face.getContext('2d')
  ctx.imageSmoothingEnabled = false
  // Both classic and modern layouts have the same head and hat UVs.
  for (const x of [size, 5 * size]) {
    ctx.drawImage(skin, x, size, size, size, 0, 0, side, side)
  }
  return face
}

function tabLoad () {
  for (const [name, job] of tabQueue) {
    if (tabLoading >= 3) break
    if (job.started) continue
    if (!job.rows.size) {
      tabQueue.delete(name)
      continue
    }
    job.started = true
    tabLoading++
    const skin = new Image()
    skin.decoding = 'async'
    skin.fetchPriority = 'low'
    skin.src = '/lc/getSkin.php?type=skin&user=' + encodeURIComponent(name)
    skin.decode().then(() => tabPortrait(skin)).catch(() => null).then(face => {
      tabFaces.set(name, { face, expires: Date.now() + (face ? 300000 : 30000) })
      if (tabFaces.size > 64) tabFaces.delete(tabFaces.keys().next().value)
      if (face) for (const row of job.rows) tabDraw(row, face)
    }).finally(() => {
      tabQueue.delete(name)
      tabLoading--
      tabLoad()
    })
  }
}

function tabDraw (row, face) {
  row.width = row.height = face.width
  row.getContext('2d').drawImage(face, 0, 0)
}

function tabHead (name) {
  if (!name) return null
  let previous, job
  return (0,r.jsx)('canvas', {
    className: 'logixy-tab-head',
    'aria-hidden': true,
    width: 8, height: 8,
    style: { float: 'left', width: 8, height: 8, marginRight: 2, imageRendering: 'pixelated',
      background: 'url("./textures/entity/steve.png") -8px -8px / 64px auto no-repeat' },
    ref (row) {
      if (previous) job?.rows.delete(previous)
      previous = row
      if (!row) return
      const cached = tabFaces.get(name)
      if (cached?.expires > Date.now()) {
        if (cached.face) tabDraw(row, cached.face)
        return
      }
      tabFaces.delete(name)
      job = tabQueue.get(name)
      if (!job) tabQueue.set(name, job = { rows: new Set() })
      job.rows.add(row)
      tabLoad()
    }
  })
}
