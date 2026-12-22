const { tx, live } = require('./rentals')
const Booking = require('../models/Booking')
const { check } = require('./rules')
module.exports = (Model, key, req) =>
  tx(async (session) => {
    const id = req.params.id
    const item = await Model.findOneAndUpdate(
      { _id: id, deletedAt: null },
      { deletedAt: new Date(), deletedBy: req.user._id },
      { session },
    )
    check(item, 'Record missing', 404)
    check(
      !(await Booking.exists({ [key]: id, ...live() }).session(session)),
      'Resolve open rentals before archiving',
      409,
    )
    return item
  })
