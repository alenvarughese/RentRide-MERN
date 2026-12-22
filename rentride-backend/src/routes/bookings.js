const express = require('express')
const router = express.Router()
const mongoose = require('mongoose')
const Booking = require('../models/Booking')
const Vehicle = require('../models/Vehicle')
const PDFDocument = require('pdfkit')
const User = require('../models/User')
const { protect, authorize } = require('../middleware/auth')
const { change } = require('../services/rentals')
const { check, refundAmount } = require('../services/rules')
const wrap = (fn) => (req, res, next) => fn(req, res).catch(next)
// @GET /api/bookings/admin/analytics — admin only
router.get(
  '/admin/analytics',
  protect,
  authorize('admin'),
  async (req, res) => {
    try {
      // 1. Monthly Revenue
      const monthlyRevenue = await Booking.aggregate([
        {
          $match: {
            status: 'completed',
            paymentStatus: {
              $in: ['paid', 'refund_pending', 'partial_refund'],
            },
            pickupDate: {
              $gte: new Date(Date.UTC(new Date().getUTCFullYear(), 0, 1)),
              $lt: new Date(Date.UTC(new Date().getUTCFullYear() + 1, 0, 1)),
            },
          },
        },
        {
          $group: {
            _id: { $month: '$pickupDate' },
            total: {
              $sum: {
                $subtract: [
                  {
                    $add: ['$totalAmount', { $ifNull: ['$extensionTotal', 0] }],
                  },
                  '$deposit',
                ],
              },
            },
          },
        },
        { $sort: { _id: 1 } },
      ])

      // 2. Most Popular Cars (by booking count)
      const popularVehicles = await Booking.aggregate([
        { $group: { _id: '$vehicle', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 5 },
        {
          $lookup: {
            from: 'vehicles',
            localField: '_id',
            foreignField: '_id',
            as: 'vehicleInfo',
          },
        },
        { $unwind: '$vehicleInfo' },
        { $project: { name: '$vehicleInfo.name', count: 1 } },
      ])

      // 3. Peak Booking Times (by hour of day)
      const peakTimes = await Booking.aggregate([
        {
          $project: {
            hour: { $hour: '$createdAt' },
          },
        },
        {
          $group: {
            _id: '$hour',
            count: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
      ])

      // 4. Fleet Utilization (active/confirmed cars / total cars)
      const activeRentals = await Booking.countDocuments({
        status: { $in: ['active', 'overdue'] },
      })
      const totalVehicles = await Vehicle.countDocuments({ deletedAt: null })
      const fleetUtilization =
        totalVehicles > 0
          ? Math.round((activeRentals / totalVehicles) * 100)
          : 0

      // 5. Available Fleet (Cars ready for rent)
      const availableFleet = await Vehicle.countDocuments({
        available: true,
        status: 'available',
        deletedAt: null,
      })

      // 6. Pending Verifications
      const pendingVerifications = await User.countDocuments({
        isVerified: 'pending',
      })

      res.json({
        success: true,
        data: {
          monthlyRevenue,
          popularVehicles,
          peakTimes,
          activeRentals,
          fleetUtilization,
          availableFleet,
          pendingVerifications,
        },
      })
    } catch (err) {
      res.status(500).json({ success: false, message: err.message })
    }
  },
)

// @POST /api/bookings
router.post('/', protect, (req, res) =>
  res.status(410).json({ message: 'Use the reserved checkout flow' }),
)

// @GET /api/bookings/my
router.get('/my', protect, async (req, res) => {
  try {
    const bookings = await Booking.find({ user: req.user._id })
      .select('+pickupCode')
      .populate('vehicle', 'name images type location')
      .sort({ createdAt: -1 })
    res.json({ success: true, bookings })
  } catch (err) {
    res.status(500).json({ success: false, message: err.message })
  }
})

// @GET /api/bookings/:id
router.get('/:id', protect, async (req, res) => {
  try {
    const booking = await Booking.findOne(
      mongoose.isValidObjectId(req.params.id)
        ? { _id: req.params.id }
        : { bookingId: req.params.id },
    )
      .populate('vehicle')
      .populate('user', 'name email phone')
    if (!booking)
      return res
        .status(404)
        .json({ success: false, message: 'Booking not found' })
    if (
      booking.user._id.toString() !== req.user._id.toString() &&
      req.user.role !== 'admin'
    ) {
      return res.status(403).json({ success: false, message: 'Not authorised' })
    }
    res.json({ success: true, booking })
  } catch (err) {
    res.status(500).json({ success: false, message: err.message })
  }
})

// @PATCH /api/bookings/:id/cancel
router.get(
  '/:id/refund-preview',
  protect,
  wrap(async (req, res) => {
    const b = await Booking.findOne({ _id: req.params.id, user: req.user._id })
    check(b, 'Booking missing', 404)
    res.json({ amount: refundAmount(b, false) })
  }),
)
router.patch(
  '/:id/cancel',
  protect,
  wrap(async (req, res) => {
    const booking = await change(
      req.params.id,
      { ...req.body, status: 'cancelled' },
      req.user,
    )
    res.json({ success: true, booking })
  }),
)

// ADMIN ROUTES

// @GET /api/bookings - Admin only
router.get('/', protect, authorize('admin'), async (req, res) => {
  try {
    const { page = 1, limit = 20 } = req.query
    const skip = (Number(page) - 1) * Number(limit)
    const [bookings, total] = await Promise.all([
      Booking.find()
        .populate('user', 'name email phone')
        .populate('vehicle', 'name images type pricePerDay')
        .skip(skip)
        .limit(Number(limit))
        .sort({ createdAt: -1 }),
      Booking.countDocuments(),
    ])
    res.json({ success: true, count: bookings.length, total, bookings })
  } catch (err) {
    res.status(500).json({ success: false, message: err.message })
  }
})

// @PATCH /api/bookings/:id/status - Admin only
router.patch(
  '/:id/status',
  protect,
  authorize('admin'),
  wrap(async (req, res) => {
    const booking = await change(req.params.id, req.body, req.user)
    res.json({ success: true, booking })
  }),
)

// @GET /api/bookings/:id/invoice - Generate PDF Invoice
router.get('/:id/invoice', protect, async (req, res) => {
  try {
    const id = req.params.id
    const query = mongoose.Types.ObjectId.isValid(id)
      ? { $or: [{ _id: id }, { bookingId: id }] }
      : { bookingId: id }

    const booking = await Booking.findOne(query)
      .populate('vehicle')
      .populate('user', 'name email')

    if (!booking)
      return res
        .status(404)
        .json({ success: false, message: 'Booking not found' })
    if (
      booking.user._id.toString() !== req.user._id.toString() &&
      req.user.role !== 'admin'
    ) {
      return res.status(403).json({ success: false, message: 'Not authorised' })
    }

    if (!booking.paymentIntentId && booking.paymentStatus !== 'paid')
      return res.status(409).json({ message: 'Payment receipt unavailable' })
    const doc = new PDFDocument({ margin: 50 })
    const filename = `Invoice-${booking.bookingId}.pdf`

    res.setHeader('Content-disposition', `attachment; filename="${filename}"`)
    res.setHeader('Content-type', 'application/pdf')

    doc.pipe(res)

    // Header
    doc
      .fillColor('#f97316')
      .fontSize(30)
      .text('RENTRIDE', 50, 50, { align: 'left' })
    doc
      .fillColor('#444444')
      .fontSize(10)
      .text('Premium Car Rental Service', 50, 85)
    doc.fontSize(20).text('INVOICE', 0, 50, { align: 'right' })
    doc
      .fontSize(10)
      .text(`Invoice #: ${booking.bookingId}`, 0, 75, { align: 'right' })
    doc.text(`Date: ${new Date().toLocaleDateString()}`, 0, 90, {
      align: 'right',
    })

    doc.moveDown(2)
    doc
      .strokeColor('#eeeeee')
      .lineWidth(1)
      .moveTo(50, 120)
      .lineTo(550, 120)
      .stroke()

    // Bill To
    doc.fontSize(12).fillColor('#000000').text('BILL TO:', 50, 140)
    doc
      .fontSize(10)
      .fillColor('#444444')
      .text(booking.user?.name || 'Customer', 50, 155)
    doc.text(booking.user?.email || '', 50, 170)

    // Vehicle Info
    doc.fontSize(12).fillColor('#000000').text('VEHICLE:', 300, 140)
    doc
      .fontSize(10)
      .fillColor('#444444')
      .text(booking.vehicle?.name || 'N/A', 300, 155)
    doc.text(`${booking.days || 1} Days Rental`, 300, 170)
    doc.text(
      `${booking.pickupDate ? new Date(booking.pickupDate).toLocaleDateString() : ''} to ${booking.returnDate ? new Date(booking.returnDate).toLocaleDateString() : ''}`,
      300,
      185,
    )

    doc.moveDown(4)

    // Table Header
    const tableTop = 240
    doc.fontSize(10).fillColor('#000000').font('Helvetica-Bold')
    doc.text('Description', 50, tableTop)
    doc.text('Amount', 450, tableTop, { align: 'right' })
    doc
      .strokeColor('#eeeeee')
      .moveTo(50, tableTop + 15)
      .lineTo(550, tableTop + 15)
      .stroke()

    // Table Content
    let y = tableTop + 30
    doc.font('Helvetica')
    doc.text(`Rental (${booking.hours || booking.days * 24} hours)`, 50, y)
    doc.text(`Rs. ${(booking.vehicleCost || 0).toLocaleString()}`, 450, y, {
      align: 'right',
    })

    y += 20
    doc.text('Add-ons (GPS, Insurance, etc.)', 50, y)
    doc.text(`Rs. ${(booking.addonCost || 0).toLocaleString()}`, 450, y, {
      align: 'right',
    })

    y += 20
    doc.text('Taxes (GST 18%)', 50, y)
    doc.text(`Rs. ${(booking.taxes || 0).toLocaleString()}`, 450, y, {
      align: 'right',
    })

    y += 20
    doc.text('Security Deposit (Refundable)', 50, y)
    doc.text(`Rs. ${(booking.deposit || 0).toLocaleString()}`, 450, y, {
      align: 'right',
    })

    if (booking.discount > 0) {
      y += 20
      doc
        .fillColor('#10b981')
        .text(`Promo Discount (${booking.promoCode || 'PRM'})`, 50, y)
      doc.text(`- Rs. ${(booking.discount || 0).toLocaleString()}`, 450, y, {
        align: 'right',
      })
    }

    if (booking.pointsRedeemed) {
      y += 20
      doc.text('RidePoints redeemed', 50, y)
      doc.text('- Rs. ' + booking.pointsRedeemed, 450, y, { align: 'right' })
    }
    doc.text(
      'Payment: ' +
        booking.paymentStatus +
        '  |  Deposit: ' +
        (booking.depositStatus || 'pending'),
      50,
      y + 22,
    )
    y += 55
    doc
      .strokeColor('#f97316')
      .lineWidth(2)
      .moveTo(350, y)
      .lineTo(550, y)
      .stroke()

    y += 15
    doc
      .fontSize(15)
      .fillColor('#000000')
      .font('Helvetica-Bold')
      .text('ORIGINAL PAID:', 295, y)
    doc
      .fillColor('#f97316')
      .text(`Rs. ${(booking.totalAmount || 0).toLocaleString()}`, 450, y, {
        align: 'right',
      })

    // Footer
    doc
      .fontSize(10)
      .fillColor('#888888')
      .font('Helvetica')
      .text('Thank you for choosing RentRide!', 50, 700, {
        align: 'center',
        width: 500,
      })
    doc.text(
      'This is a computer generated invoice and does not require a physical signature.',
      50,
      715,
      { align: 'center', width: 500 },
    )

    doc.end()
  } catch (err) {
    res.status(500).json({ success: false, message: err.message })
  }
})

module.exports = router
