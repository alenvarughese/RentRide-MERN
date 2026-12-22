const Booking = require('../models/Booking')
const Vehicle = require('../models/Vehicle')
const { check, times, interval, eligible, overlaps, quote } = require('./rules')
async function calculateExtension(input, user, session, services) {
  const parent = await Booking.findOne({
    _id: input.extend,
    user,
    status: 'active',
    paymentStatus: 'paid',
  }).session(session)
  check(parent, 'Select an active paid rental', 409)
  const v = session
    ? await Vehicle.findOneAndUpdate(
        { _id: parent.vehicle },
        { $inc: { reservationVersion: 1 } },
        { session, new: true },
      )
    : await Vehicle.findById(parent.vehicle)
  const fields = {
    pickupDate: parent.returnDate.toISOString().slice(0, 10),
    pickupTime: parent.returnTime,
    returnDate: input.returnDate,
    returnTime: input.returnTime,
  }
  const p = interval(fields)
  check(
    +p.pickupAt === +times(parent).end &&
      p.returnAt - times(parent).start <= 90 * 86400000,
    'Invalid extension period',
  )
  check(eligible(v, p), 'Vehicle unavailable')
  const conflicts = await services.schedule(
    { vehicle: v._id, _id: { $ne: parent._id } },
    session,
  )
  check(
    !conflicts.some((x) => overlaps(x, p)),
    'Extension conflicts with another reservation',
    409,
  )
  const q = quote(v, p, { selectedAddons: parent.selectedAddons })
  return {
    ...q,
    ...fields,
    vehicle: v._id,
    extendsBooking: parent._id,
    totalAmount: q.totalAmount - q.deposit,
    deposit: 0,
  }
}
module.exports = calculateExtension
