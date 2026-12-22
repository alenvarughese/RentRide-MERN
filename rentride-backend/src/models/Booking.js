const mongoose = require('mongoose')

const bookingSchema = new mongoose.Schema(
  {
    extendsBooking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking' },
    extensionTotal: { type: Number, default: 0 },
    extensionHours: { type: Number, default: 0 },
    extraKm: Number,
    fuelShortfall: Number,
    suggestedLateFee: Number,
    pickupAt: Date,
    returnAt: Date,
    hours: Number,
    expiresAt: Date,
    checkoutId: String,
    pickupCode: { type: String, select: false },
    pickupOdometer: Number,
    returnOdometer: Number,
    pickupFuel: Number,
    returnFuel: Number,
    lateMinutes: Number,
    deduction: Number,
    settlementReason: String,
    depositStatus: String,
    history: [{ status: String, at: Date, actor: String, reason: String }],
    bookingId: { type: String, unique: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    vehicle: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Vehicle',
      required: true,
    },
    pickupDate: { type: Date, required: true },
    returnDate: { type: Date, required: true },
    pickupTime: { type: String, required: true },
    returnTime: { type: String, required: true },
    days: { type: Number, required: true },
    vehicleCost: { type: Number, required: true },
    addonCost: { type: Number, default: 0 },
    taxes: { type: Number, default: 0 },
    deposit: { type: Number, default: 5000 },
    totalAmount: { type: Number, required: true },
    selectedAddons: [{ type: String }],
    status: {
      type: String,
      enum: [
        'extended',
        'refund-review',
        'held',
        'expired',
        'overdue',
        'returned',
        'inspection',
        'no-show',
        'pending',
        'confirmed',
        'active',
        'completed',
        'cancelled',
      ],
      default: 'pending',
    },
    paymentStatus: {
      type: String,
      enum: [
        'pending',
        'paid',
        'refund_pending',
        'partial_refund',
        'refunded',
        'failed',
      ],
      default: 'pending',
    },
    paymentMethod: {
      type: String,
      enum: ['card', 'upi', 'netbanking', 'cash'],
    },
    paymentIntentId: { type: String },
    discount: { type: Number, default: 0 },
    promoCode: { type: String },
    notes: String,
    cancellationReason: String,
    cancelledAt: Date,
    pointsRedeemed: { type: Number, default: 0 },
    pointsEarned: { type: Number, default: 0 },
  },
  { timestamps: true },
)

bookingSchema.pre('save', function (next) {
  if (!this.bookingId) {
    this.bookingId = `BK-${new Date().getFullYear()}-${require('crypto').randomUUID().slice(0, 12)}`
  }
  next()
})

bookingSchema.index(
  { paymentIntentId: 1 },
  {
    unique: true,
    partialFilterExpression: { paymentIntentId: { $type: 'string' } },
  },
)
bookingSchema.index({ status: 1, expiresAt: 1 })
bookingSchema.index({ user: 1, status: 1 })
bookingSchema.index({ vehicle: 1, pickupDate: 1, returnDate: 1 })

module.exports = mongoose.model('Booking', bookingSchema)
