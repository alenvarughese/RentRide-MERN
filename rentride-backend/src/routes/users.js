const express = require('express')
const router = express.Router()
const User = require('../models/User')
const { protect, authorize } = require('../middleware/auth')
const { Document, Audit } = require('../models/Operations')
const upload = require('../middleware/upload')

// @GET /api/users/profile
router.get('/profile', protect, async (req, res) => {
  try {
    const user = await User.findById(req.user._id)
    res.json({ success: true, user })
  } catch (err) {
    res
      .status(err.status || 500)
      .json({
        success: false,
        message: err.status ? err.message : 'User operation failed',
      })
  }
})

// @PUT /api/users/profile
router.put('/profile', protect, async (req, res) => {
  try {
    const { name, phone, address, drivingLicense, drivingLicenseImage } =
      req.body

    const updateData = { name, phone, address, drivingLicense }
    if (
      drivingLicense !== undefined &&
      drivingLicense !== req.user.drivingLicense
    )
      updateData.isVerified = 'pending'
    const user = await User.findByIdAndUpdate(req.user._id, updateData, {
      new: true,
      runValidators: true,
    })
    res.json({ success: true, user })
  } catch (err) {
    res.status(400).json({ success: false, message: err.message })
  }
})

// @POST /api/users/upload-license
router.post(
  '/upload-license',
  protect,
  upload.single('license'),
  async (req, res) => {
    try {
      if (!req.file) {
        return res
          .status(400)
          .json({ success: false, message: 'Please upload an image' })
      }

      const { buffer: bytes, mimetype: mime } = req.file
      const magic = { 'image/png': '89504e470d0a1a0a', 'image/jpeg': 'ffd8ff' }
      if (
        !magic[mime] ||
        !bytes.subarray(0, 8).toString('hex').startsWith(magic[mime])
      )
        return res.status(400).json({ message: 'Upload a JPEG or PNG' })
      const imageUrl = '/api/users/' + req.user.id + '/license'
      const user = await require('../services/rentals').tx(async (session) => {
        await Document.findOneAndUpdate(
          { user: req.user._id },
          { bytes, mime },
          { upsert: true, session },
        )
        return User.findByIdAndUpdate(
          req.user._id,
          { drivingLicenseImage: imageUrl, isVerified: 'pending' },
          { new: true, session },
        )
      })
      res.json({
        success: true,
        message: 'License uploaded successfully',
        imageUrl,
        user,
      })
    } catch (err) {
      res
        .status(err.status || 500)
        .json({
          success: false,
          message: err.status ? err.message : 'User operation failed',
        })
    }
  },
)

router.get('/:id/license', protect, async (req, res, next) => {
  try {
    if (req.user.role !== 'admin' && req.user.id !== req.params.id)
      return res.sendStatus(403)
    const doc = await Document.findOne({ user: req.params.id })
    if (!doc) return res.sendStatus(404)
    await Audit.create({
      actor: req.user._id,
      action: 'license viewed',
      entity: req.params.id,
    })
    res.set('Cache-Control', 'private, no-store').type(doc.mime).send(doc.bytes)
  } catch (e) {
    next(e)
  }
})
// @PATCH /api/users/:id/verify — admin only
router.patch('/:id/verify', protect, authorize('admin'), async (req, res) => {
  try {
    const { status } = req.body // 'verified' or 'rejected'
    if (
      status === 'verified' &&
      !(await Document.exists({ user: req.params.id }))
    )
      return res
        .status(409)
        .json({ message: 'Ask the driver to upload a private document first' })
    if (!['verified', 'rejected'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid status' })
    }

    const user = await User.findByIdAndUpdate(
      req.params.id,
      { isVerified: status },
      { new: true },
    )
    res.json({ success: true, user })
  } catch (err) {
    res.status(400).json({ success: false, message: err.message })
  }
})

// @PUT /api/users/change-password
router.put('/change-password', protect, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body
    const user = await User.findById(req.user._id).select('+password')
    if (!(await user.matchPassword(currentPassword))) {
      return res
        .status(400)
        .json({ success: false, message: 'Current password is incorrect' })
    }
    if (
      typeof newPassword !== 'string' ||
      newPassword.length < 10 ||
      Buffer.byteLength(newPassword) > 72
    )
      return res
        .status(400)
        .json({ message: 'Use 10 or more characters, up to 72 bytes' })
    user.sessionVersion += 1
    user.password = newPassword
    await user.save()
    res.json({ success: true, message: 'Password updated successfully' })
  } catch (err) {
    res.status(400).json({ success: false, message: err.message })
  }
})

// @GET /api/users — admin only
router.get('/', protect, authorize('admin'), async (req, res) => {
  try {
    const { page = 1, limit = 20 } = req.query
    const skip = (Number(page) - 1) * Number(limit)
    const [users, total] = await Promise.all([
      User.find({ deletedAt: null })
        .skip(skip)
        .limit(Number(limit))
        .sort({ createdAt: -1 }),
      User.countDocuments({ deletedAt: null }),
    ])
    res.json({ success: true, count: users.length, total, users })
  } catch (err) {
    res
      .status(err.status || 500)
      .json({
        success: false,
        message: err.status ? err.message : 'User operation failed',
      })
  }
})

// @DELETE /api/users/:id — admin only
router.delete('/:id', protect, authorize('admin'), async (req, res) => {
  try {
    if (req.params.id === req.user.id) return res.sendStatus(409)
    await require('../services/archive')(User, 'user', req)
    res.json({ success: true, message: 'User deleted' })
  } catch (err) {
    res
      .status(err.status || 500)
      .json({
        success: false,
        message: err.status ? err.message : 'User operation failed',
      })
  }
})

module.exports = router
