const router = require('express').Router()
const { ServiceWindow, Photo } = require('../models/Operations')
const Booking = require('../models/Booking')
const Vehicle = require('../models/Vehicle')
const { protect, authorize } = require('../middleware/auth')
const { tx, schedule } = require('../services/rentals')
const { instant, check, overlaps } = require('../services/rules')
const upload = require('../middleware/upload')
const wrap = (fn) => (req, res, next) => fn(req, res).catch(next)
router.use(protect)
router.get(
  '/maintenance',
  authorize('admin'),
  wrap(async (req, res) => {
    res.json(
      await ServiceWindow.find({ end: { $gt: new Date() } }).sort('start'),
    )
  }),
)
router.post(
  '/maintenance',
  authorize('admin'),
  wrap(async (req, res) => {
    const { vehicle, reason, from, to } = req.body
    const start = instant(...String(from).split('T')),
      end = instant(...String(to).split('T'))
    check(
      start > Date.now() &&
        end > start &&
        typeof reason === 'string' &&
        reason.trim(),
      'Select a future maintenance window and supply a reason',
    )
    const row = await tx(async (session) => {
      const v = await Vehicle.findOneAndUpdate(
        { _id: vehicle, deletedAt: null },
        { $inc: { reservationVersion: 1 } },
        { session },
      )
      check(v, 'Missing vehicle', 404)
      const conflicts = await schedule({ vehicle }, session)
      check(
        !conflicts.some((x) => overlaps(x, { pickupAt: start, returnAt: end })),
        'Existing rental or maintenance conflict',
        409,
      )
      return new ServiceWindow({
        vehicle,
        start,
        end,
        reason,
        actor: req.user.id,
      }).save({ session })
    })
    res.status(201).json(row)
  }),
)
router.delete(
  '/maintenance/:id',
  authorize('admin'),
  wrap(async (req, res) => {
    await ServiceWindow.deleteOne({ _id: req.params.id })
    res.sendStatus(204)
  }),
)
async function permitted(req) {
  const b = await Booking.findById(req.params.id)
  check(
    b && (req.user.role === 'admin' || req.user.id === String(b.user)),
    'Booking unavailable',
    404,
  )
  return b
}
router.get(
  '/:id/photos',
  wrap(async (req, res) => {
    const b = await permitted(req)
    res.json(await Photo.find({ booking: b._id }).select('phase createdAt'))
  }),
)
router.get(
  '/:id/photos/:photo',
  wrap(async (req, res) => {
    const b = await permitted(req)
    const photo = await Photo.findOne({
      _id: req.params.photo,
      booking: b._id,
    }).select('+bytes')
    check(photo, 'Missing photo', 404)
    res
      .set('Cache-Control', 'private, no-store')
      .type(photo.mime)
      .send(photo.bytes)
  }),
)
router.post(
  '/:id/photos',
  authorize('admin'),
  upload.single('photo'),
  wrap(async (req, res) => {
    const b = await permitted(req)
    const phase = {
      confirmed: 'pickup',
      active: 'return',
      overdue: 'return',
      returned: 'inspection',
      inspection: 'inspection',
    }[b.status]
    check(phase && req.file, 'A handover photo is required')
    const { mimetype: mime, buffer: bytes } = req.file
    const magic = { 'image/png': '89504e470d0a1a0a', 'image/jpeg': 'ffd8ff' }
    check(
      magic[mime] &&
        bytes.subarray(0, 8).toString('hex').startsWith(magic[mime]),
      'Upload a PNG or JPEG',
    )
    const photo = await Photo.create({
      booking: b._id,
      actor: req.user.id,
      phase,
      bytes,
      mime,
    })
    res.status(201).json({ id: photo.id })
  }),
)
module.exports = router
