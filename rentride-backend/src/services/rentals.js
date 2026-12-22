const mongoose = require('mongoose')
const Booking = require('../models/Booking')
const User = require('../models/User')
const Vehicle = require('../models/Vehicle')
const Coupon = require('../models/Coupon')
const { Audit, Ledger, Notice, Refund, Event } = require('../models/Operations')
const {
  interval,
  quote,
  check,
  eligible,
  overlaps,
  times,
  buffer,
  transitions,
  refundAmount,
} = require('./rules')
const tx = (fn) =>
  mongoose.connection.transaction(fn, {
    readPreference: 'primary',
    writeConcern: { w: 'majority' },
  })
const live = () => ({
  $or: [
    {
      status: {
        $in: [
          'confirmed',
          'active',
          'pending',
          'overdue',
          'returned',
          'inspection',
        ],
      },
    },
    { status: 'held', expiresAt: { $gt: new Date() } },
  ],
})
async function schedule(filter = {}, session = null) {
  const rows = await Booking.find({ ...filter, ...live() })
    .select(
      'vehicle pickupDate pickupTime returnDate returnTime pickupAt returnAt status',
    )
    .session(session)
  const maintenance = await require('../models/Operations')
    .ServiceWindow.find({
      ...(filter.vehicle ? { vehicle: filter.vehicle } : {}),
      end: { $gt: new Date(Date.now() - buffer) },
    })
    .session(session)
  return rows
    .map((b) => {
      const period = times(b)
      if (
        ['active', 'overdue', 'returned', 'inspection'].includes(b.status) &&
        +period.end <= Date.now()
      )
        period.end = new Date(Date.now() + 86400000)
      return { ...period, vehicle: String(b.vehicle), status: b.status }
    })
    .filter((b) => +b.end + buffer > Date.now())
    .concat(
      maintenance.map((x) => ({
        start: x.start,
        end: x.end,
        vehicle: String(x.vehicle),
        status: 'maintenance',
      })),
    )
}
async function calculate(input, userId, session = null) {
  if (input.extend)
    return require('./extensions')(input, userId, session, { schedule })
  const p = interval(input)
  // Serialize competing transactions on the same vehicle before reading reservations.
  const v = session
    ? await Vehicle.findOneAndUpdate(
        { _id: input.vehicleId },
        { $inc: { reservationVersion: 1 } },
        { new: true, session },
      )
    : await Vehicle.findById(input.vehicleId)
  check(eligible(v, p), 'Vehicle unavailable or service due', 409)
  const conflicts = await schedule({ vehicle: v._id }, session)
  check(
    !conflicts.some((b) => overlaps(b, p)),
    'Choose another time. This slot overlaps a reservation or turnaround.',
    409,
  )
  const filter = { _id: userId, deletedAt: null }
  const user = session
    ? await User.findOneAndUpdate(
        filter,
        { $inc: { reservationVersion: 1 } },
        { session, new: true },
      )
    : await User.findOne(filter)
  check(user?.emailVerifiedAt, 'Verify your email in the dashboard first', 403)
  check(
    user?.isVerified === 'verified',
    'Verify your driving licence first',
    403,
  )
  const coupon = input.promoCode
    ? await Coupon.findOne({
        code: String(input.promoCode).trim().toUpperCase(),
      }).session(session)
    : null
  return quote(v, p, input, coupon, user.loyaltyPoints)
}
async function points(b, amount, action, session, user = b.user) {
  if (!amount) return
  const result = await User.updateOne(
    { _id: user, ...(amount < 0 ? { loyaltyPoints: { $gte: -amount } } : {}) },
    { $inc: { loyaltyPoints: amount } },
    { session },
  )
  check(result.matchedCount, 'Points balance changed', 409)
  await new Ledger({ user, booking: b._id, points: amount, action }).save({
    session,
  })
}
async function hold(input, user) {
  return tx(async (session) => {
    const q = await calculate(input, user, session)
    check(
      input.expectedTotal === q.totalAmount,
      'Price changed. Refresh your quote.',
      409,
    )
    const { pickupDate, returnDate, pickupTime, returnTime, vehicleId, notes } =
      input
    const b = new Booking({
      ...q,
      user,
      vehicle: q.vehicle || vehicleId,
      pickupDate: q.pickupDate || pickupDate,
      returnDate: q.returnDate || returnDate,
      pickupTime: q.pickupTime || pickupTime,
      returnTime: q.returnTime || returnTime,
      notes: String(notes || '').slice(0, 500),
      paymentMethod: 'card',
      status: 'held',
      expiresAt: new Date(Math.min(Date.now() + 15 * 60000, +q.pickupAt)),
    })
    await points(b, -q.pointsRedeemed, 'reserved', session)
    if (q.promoCode)
      await Coupon.updateOne(
        { code: q.promoCode },
        { $inc: { usedCount: 1 } },
        { session },
      )
    b.history.push({ status: 'held', at: new Date(), actor: String(user) })
    return b.save({ session })
  })
}
async function release(b, session) {
  await points(b, b.pointsRedeemed, 'released', session)
  if (b.promoCode)
    await Coupon.updateOne(
      { code: b.promoCode, usedCount: { $gt: 0 } },
      { $inc: { usedCount: -1 } },
      { session },
    )
}
async function queueRefund(b, amount, kind, session) {
  check(
    b.paymentIntentId,
    'Missing payment reference. Reconcile before settlement.',
    409,
  )
  if (!amount) return
  await new Refund({
    booking: b._id,
    intent: b.paymentIntentId,
    amount,
    kind,
    status: 'queued',
  }).save({ session })
  b.paymentStatus = 'refund_pending'
  b.depositStatus = 'refund_pending'
}
async function record(b, status, actor, reason, session) {
  const previous = b.status
  b.status = status
  b.history.push({ status, at: new Date(), actor: String(actor), reason })
  await new Audit({
    actor: mongoose.isValidObjectId(actor) ? actor : undefined,
    action: 'booking',
    entity: String(b._id),
    previous,
    current: status,
    reason,
  }).save({ session })
  await new Notice({
    user: b.user,
    booking: b._id,
    key: b._id + ':' + status,
    message: b.bookingId + ' • ' + status + ' • Payment: ' + b.paymentStatus,
  }).save({ session })
  return b.save({ session })
}
async function expire(id) {
  return tx(async (session) => {
    const b = await Booking.findOne({ _id: id, status: 'held' }).session(
      session,
    )
    if (!b) return
    await release(b, session)
    b.paymentStatus = 'failed'
    return record(b, 'expired', 'system', 'Checkout ended', session)
  })
}
async function paid(cs) {
  check(
    cs.payment_status === 'paid' && cs.payment_intent,
    'Payment incomplete',
    409,
  )
  return tx(async (session) => {
    const b = await Booking.findById(cs.metadata.booking).session(session)
    check(
      b &&
        String(b.user) === cs.metadata.user &&
        cs.currency === 'inr' &&
        cs.amount_total === Math.round(b.totalAmount * 100) &&
        (!b.checkoutId || b.checkoutId === cs.id),
      'Payment does not match reservation',
      409,
    )
    if (b.paymentIntentId === cs.payment_intent) return b
    check(!b.paymentIntentId, 'Payment already associated', 409)
    await new Event({ key: cs.payment_intent, booking: b._id }).save({
      session,
    })
    b.paymentIntentId = cs.payment_intent
    b.checkoutId = cs.id
    b.paymentStatus = 'paid'
    const v = await Vehicle.findOneAndUpdate(
      { _id: b.vehicle },
      { $inc: { reservationVersion: 1 } },
      { session, new: true },
    )
    const parent = b.extendsBooking
      ? await Booking.findById(b.extendsBooking).session(session)
      : null
    const validExtension =
      !b.extendsBooking ||
      (parent?.status === 'active' && +times(parent).end === +b.pickupAt)
    const ok =
      validExtension &&
      b.status === 'held' &&
      b.expiresAt > Date.now() &&
      eligible(v, b)
    if (!ok) {
      if (b.status === 'held') await release(b, session)
      await queueRefund(b, b.totalAmount, 'late payment', session)
      return record(
        b,
        'refund-review',
        'stripe',
        'Payment outside reservation',
        session,
      )
    }
    if (parent) {
      parent.returnAt = b.returnAt
      parent.returnDate = b.returnDate
      parent.returnTime = b.returnTime
      parent.extensionTotal = (parent.extensionTotal || 0) + b.totalAmount
      parent.extensionHours = (parent.extensionHours || 0) + b.hours
      parent.history.push({
        at: new Date(),
        actor: 'stripe',
        status: 'extended',
        reason: b.bookingId,
      })
      await parent.save({ session })
      return record(b, 'extended', 'stripe', 'Rental extended', session)
    }
    b.pickupCode = String(require('crypto').randomInt(100000, 1000000))
    b.depositStatus = 'held'
    return record(b, 'confirmed', 'stripe', 'Paid', session)
  })
}
async function change(id, input, actor) {
  return tx(async (session) => {
    const b = await Booking.findById(id).select('+pickupCode').session(session)
    check(b, 'Booking missing', 404)
    const admin = actor.role === 'admin',
      next = input.status
    check(
      admin || (String(actor._id) === String(b.user) && next === 'cancelled'),
      'Forbidden',
      403,
    )
    check(
      transitions[b.status]?.includes(next),
      'Invalid booking transition',
      409,
    )
    const reason = String(input.reason || '').slice(0, 500)
    const v = await Vehicle.findOneAndUpdate(
      { _id: b.vehicle },
      { $inc: { reservationVersion: 1 } },
      { session, new: true },
    )
    const period = times(b)
    if (next === 'cancelled' || next === 'no-show') {
      if (next === 'no-show')
        check(period.start <= Date.now(), 'Pickup has not passed')
      else
        check(
          admin || period.start > Date.now(),
          'Contact support after pickup time',
        )
      b.cancelledAt = new Date()
      b.cancellationReason = reason
      check(
        !b.extendsBooking || b.status === 'held',
        'Extension already processed',
      )
      const amount = next === 'no-show' ? b.deposit : refundAmount(b, admin)
      if (!admin)
        check(
          input.expectedRefund === amount,
          'Refund changed. Review again.',
          409,
        )
      if (b.paymentStatus === 'paid')
        await queueRefund(b, amount, 'cancellation', session)
      if (next === 'cancelled') await release(b, session)
    } else {
      check(b.paymentStatus === 'paid', 'Payment required', 409)
      if (next === 'confirmed') {
        check(
          period.end > Date.now(),
          'Booking return time has already passed',
        )
        check(
          v &&
            !v.deletedAt &&
            ['available', 'rented'].includes(v.status) &&
            (v.available || v.status === 'rented'),
          'Vehicle is not available for booking',
        )
        const docLabels = {
          nextServiceDate: 'service date',
          insuranceExpiry: 'insurance',
          pucExpiry: 'PUC',
        }
        const expiredDocs = Object.entries(docLabels)
          .filter(
            ([k]) =>
              v.maintenanceStatus?.[k] &&
              +new Date(v.maintenanceStatus[k]) < +period.end,
          )
          .map(([, label]) => label)
        check(
          expiredDocs.length === 0,
          `Vehicle ${expiredDocs.join(', ')} expires before return time`,
        )
        check(
          !(
            await schedule({ vehicle: b.vehicle, _id: { $ne: b._id } }, session)
          ).some((x) =>
            overlaps(x, { pickupAt: period.start, returnAt: period.end }),
          ),
          'Conflicting reservation',
          409,
        )
        b.pickupCode = String(require('crypto').randomInt(100000, 1000000))
      }
      if (next === 'active' || next === 'returned') {
        const prefix = next === 'active' ? 'pickup' : 'return'
        check(
          Number.isSafeInteger(input.odometer) &&
            input.odometer >=
              (b.pickupOdometer || v.maintenanceStatus?.currentOdometer || 0) &&
            Number.isInteger(input.fuel) &&
            input.fuel >= 0 &&
            input.fuel <= 100,
          'Invalid odometer or fuel',
        )
        b[prefix + 'Odometer'] = input.odometer
        b[prefix + 'Fuel'] = input.fuel
        if (next === 'active') {
          check(
            b.pickupCode && b.pickupCode === input.code,
            'Incorrect pickup code',
            403,
          )
          check(
            period.start <= Date.now() &&
              period.end > Date.now() &&
              v.status === 'available' &&
              eligible(v, { returnAt: period.end }),
            'Outside pickup window or unavailable',
          )
          check(
            await User.exists({
              _id: b.user,
              isVerified: 'verified',
              deletedAt: null,
            }).session(session),
            'Driver verification required',
          )
          b.pickupCode = undefined
          v.status = 'rented'
        } else {
          b.lateMinutes = Math.max(
            0,
            Math.ceil((Date.now() - period.end) / 60000),
          )
          b.extraKm = Math.max(
            0,
            input.odometer -
              b.pickupOdometer -
              (v.mileageLimit || Infinity) *
                Math.ceil(
                  ((b.hours || b.days * 24) + (b.extensionHours || 0)) / 24,
                ),
          )
          b.fuelShortfall = Math.max(0, b.pickupFuel - input.fuel)
          b.suggestedLateFee = Math.ceil(b.lateMinutes / 60) * v.pricePerHour
          v.maintenanceStatus.currentOdometer = input.odometer
        }
        await v.save({ session })
      }
      if (next === 'overdue') check(period.end < Date.now(), 'Not overdue')
      if (next === 'completed') {
        const deduction = input.deduction
        check(
          Number.isSafeInteger(deduction) &&
            deduction >= 0 &&
            deduction <= b.deposit &&
            (!deduction || reason.trim()),
          'Check deduction and reason',
        )
        b.deduction = deduction
        b.settlementReason = reason
        b.depositStatus = 'retained'
        await queueRefund(b, b.deposit - deduction, 'deposit', session)
        if (v.status === 'rented') {
          v.status = 'available'
          await v.save({ session })
        }
        b.pointsEarned = Math.max(
          0,
          Math.floor(
            (b.totalAmount + (b.extensionTotal || 0) - b.deposit) / 100,
          ),
        )
        await points(b, b.pointsEarned, 'earned', session)
        const user = await User.findById(b.user).session(session)
        if (
          user.referredBy &&
          !(await Booking.exists({ user: b.user, status: 'completed' }).session(
            session,
          ))
        ) {
          const ref = await User.findOne({
            referralCode: user.referredBy,
            _id: { $ne: b.user },
          }).session(session)
          if (ref) {
            await points(b, 500, 'referral', session, ref._id)
            await points(b, 200, 'referral', session)
          }
        }
      }
    }
    await record(b, next, actor._id, reason, session)
    return { status: b.status, paymentStatus: b.paymentStatus }
  })
}
module.exports = { tx, live, schedule, calculate, hold, paid, expire, change }
