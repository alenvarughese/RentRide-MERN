const router = require('express').Router()
const { Ticket, Audit, Refund, Notice } = require('../models/Operations')
const { protect, authorize } = require('../middleware/auth')
const { check } = require('../services/rules')
const wrap = (fn) => (req, res, next) => fn(req, res).catch(next)
const admin = [protect, authorize('admin')]
router.post(
  '/',
  require('express-rate-limit')({ limit: 6, windowMs: 600000 }),
  wrap(async (req, res) => {
    const { name, email, subject, message } = req.body
    check(
      [name, email, subject, message].every(
        (x) => typeof x === 'string' && x.trim() && x.length <= 3000,
      ) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),
      'Complete all ticket fields',
    )
    const ticket = await Ticket.create({ name, email, subject, message })
    res.status(201).json({ ticket: ticket.id })
  }),
)
router.get(
  '/inbox',
  protect,
  wrap(async (req, res) =>
    res.json(
      await Notice.find({ user: req.user._id }).sort('-createdAt').limit(30),
    ),
  ),
)
router.get(
  '/',
  ...admin,
  wrap(async (req, res) =>
    res.json({
      tickets: await Ticket.find().sort('-createdAt').limit(100),
      audit: await Audit.find().sort('-createdAt').limit(100),
      refunds: await Refund.find().sort('-createdAt').limit(100),
    }),
  ),
)
router.patch(
  '/:id',
  ...admin,
  wrap(async (req, res) => {
    const { status, reply } = req.body
    check(
      ['open', 'in progress', 'resolved'].includes(status),
      'Unknown status',
    )
    const ticket = await Ticket.findById(req.params.id)
    check(ticket, 'Ticket missing', 404)
    if (reply) {
      check(typeof reply === 'string' && reply.length <= 3000, 'Invalid reply')
      await require('../utils/sendEmail')({
        to: ticket.email,
        subject: 'RentRide support ' + ticket.id,
        html: reply
          .replaceAll('&', '&amp;')
          .replaceAll('<', '&lt;')
          .replaceAll('>', '&gt;'),
      })
      ticket.reply = reply
    }
    ticket.status = status
    res.json(await ticket.save())
  }),
)
module.exports = router
