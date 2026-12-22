const express = require('express')
const router = express.Router()
const stripe = () => new (require('stripe'))(process.env.STRIPE_SECRET_KEY)
const { protect } = require('../middleware/auth')
const { check } = require('../services/rules')
const { calculate, hold, expire, paid, tx } = require('../services/rentals')
const { Refund, Notice } = require('../models/Operations')
const Booking = require('../models/Booking')
const User = require('../models/User')
const sendEmail = require('../utils/sendEmail')
const wrap = (fn) => (req, res, next) => fn(req, res).catch(next)
router.post(
  '/quote',
  protect,
  wrap(async (req, res) => res.json(await calculate(req.body, req.user._id))),
)
router.post(
  '/create-checkout-session',
  protect,
  wrap(async (req, res) => {
    const client = stripe()
    const origin = new URL(process.env.CLIENT_URL).origin
    check(process.env.STRIPE_WEBHOOK_SECRET, 'Payment service unavailable', 503)
    const b = await hold(req.body, req.user._id)
    const cs = await client.checkout.sessions
      .create(
        {
          mode: 'payment',
          payment_method_types: ['card'],
          line_items: [
            {
              quantity: 1,
              price_data: {
                currency: 'inr',
                product_data: {
                  name:
                    'RentRide ' +
                    b.bookingId +
                    ' · ' +
                    b.hours +
                    (b.extendsBooking
                      ? ' additional hours'
                      : ' hours including deposit'),
                },
                unit_amount: Math.round(b.totalAmount * 100),
              },
            },
          ],
          metadata: { booking: String(b._id), user: String(b.user) },
          success_url:
            origin + '/booking/success?session_id={CHECKOUT_SESSION_ID}',
          cancel_url: origin + '/dashboard',
        },
        { idempotencyKey: String(b._id) },
      )
      .catch(async (error) => {
        // Only release on a definite rejection. An ambiguous network result may still be payable.
        if (
          error.type === 'StripeInvalidRequestError' ||
          error.type === 'StripeAuthenticationError'
        )
          await expire(b.id)
        throw error
      })
    await Booking.updateOne({ _id: b._id }, { $set: { checkoutId: cs.id } })
    res.json({ url: cs.url, expiresAt: b.expiresAt })
  }),
)
router.get(
  '/verify-session/:sessionId',
  protect,
  wrap(async (req, res) => {
    const cs = await stripe().checkout.sessions.retrieve(req.params.sessionId)
    check(cs.metadata.user === String(req.user._id), 'Forbidden', 403)
    const b = await paid(cs)
    check(
      [
        'extended',
        'confirmed',
        'active',
        'returned',
        'inspection',
        'completed',
        'overdue',
      ].includes(b.status),
      'Reservation ended. Check your dashboard for the refund status.',
      409,
    )
    res.json({
      success: true,
      bookingId: b.bookingId,
      extension: !!b.extendsBooking,
    })
  }),
)
async function reconcile(ref) {
  await tx(async (session) => {
    const r = await Refund.findOne({
      $or: [
        { providerId: ref.id },
        ...(ref.metadata?.record ? [{ _id: ref.metadata.record }] : []),
      ],
    }).session(session)
    if (!r || r.status === 'succeeded') return
    check(
      ref.payment_intent === r.intent &&
        ref.amount === Math.round(r.amount * 100) &&
        ref.currency === 'inr',
      'Refund mismatch',
    )
    r.providerId = ref.id
    r.status = ref.status
    await r.save({ session })
    if (ref.status === 'succeeded') {
      const b = await Booking.findById(r.booking).session(session)
      b.paymentStatus =
        r.amount === b.totalAmount ? 'refunded' : 'partial_refund'
      b.depositStatus = b.deduction ? 'partially refunded' : 'refunded'
      await b.save({ session })
      await new Notice({
        user: b.user,
        booking: b._id,
        key: ref.id,
        message: b.bookingId + ' refund completed: INR ' + r.amount,
      }).save({ session })
    }
  })
}
router.webhook = wrap(async (req, res) => {
  let event
  try {
    event = stripe().webhooks.constructEvent(
      req.body,
      req.headers['stripe-signature'],
      process.env.STRIPE_WEBHOOK_SECRET,
    )
  } catch {
    return res.sendStatus(400)
  }
  const obj = event.data.object
  if (
    event.type === 'checkout.session.completed' &&
    obj.metadata?.booking &&
    obj.payment_status === 'paid'
  )
    await paid(obj)
  if (event.type === 'checkout.session.expired' && obj.metadata?.booking)
    await expire(obj.metadata.booking)
  if (
    ['refund.created', 'refund.updated', 'refund.failed'].includes(event.type)
  )
    await reconcile(obj)
  res.sendStatus(200)
})
async function processJobs() {
  const run = async (rows, fn) => {
    for (const row of rows)
      try {
        await fn(row)
      } catch (e) {
        console.error('Rental job failed', row._id, e.name)
      }
  }
  await run(
    await Booking.find({
      $or: [
        { status: 'held', expiresAt: { $lte: new Date() } },
        {
          status: 'cancelled',
          checkoutId: { $type: 'string' },
          paymentStatus: 'pending',
        },
      ],
    }).limit(50),
    async (b) => {
      if (b.checkoutId) {
        const cs = await stripe().checkout.sessions.retrieve(b.checkoutId)
        if (cs.payment_status === 'paid') {
          await paid(cs)
          return
        }
        if (cs.status === 'open') await stripe().checkout.sessions.expire(cs.id)
      }
      if (b.status === 'cancelled')
        await Booking.updateOne(
          { _id: b._id, status: 'cancelled', paymentStatus: 'pending' },
          { paymentStatus: 'failed' },
        )
      else await expire(b._id)
    },
  )
  await run(
    await Refund.find({
      status: { $in: ['queued', 'pending', 'requires_action'] },
      $or: [
        { lastAttempt: null },
        { lastAttempt: { $lt: new Date(Date.now() - 60000) } },
      ],
    }).limit(30),
    async (r) => {
      if (r.providerId) {
        await Refund.updateOne(
          { _id: r._id },
          { $set: { lastAttempt: new Date() } },
        )
        return reconcile(await stripe().refunds.retrieve(r.providerId))
      }
      if (Date.now() - r.createdAt > 23 * 3600000) {
        await Refund.updateOne(
          { _id: r._id, status: 'queued' },
          { $set: { status: 'manual-review' } },
        )
        return
      }
      await Refund.updateOne(
        { _id: r._id },
        { $inc: { attempts: 1 }, $set: { lastAttempt: new Date() } },
      )
      await reconcile(
        await stripe().refunds.create(
          {
            payment_intent: r.intent,
            amount: Math.round(r.amount * 100),
            metadata: { record: String(r._id) },
          },
          { idempotencyKey: 'refund-' + r._id },
        ),
      )
    },
  )
  for (const [status, field, description] of [
    ['confirmed', 'pickupAt', 'Pickup'],
    ['active', 'returnAt', 'Return'],
  ]) {
    const soon = await Booking.find({
      status,
      [field]: { $gt: new Date(), $lt: new Date(Date.now() + 86400000) },
    })
    await run(soon, async (b) => {
      const when = b[field].toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
      })
      const key = b.id + ':' + field + ':' + b[field].getTime()
      await Notice.updateOne(
        { key },
        {
          $setOnInsert: {
            user: b.user,
            booking: b._id,
            message:
              b.bookingId + ' ' + description + ' reminder: ' + when + ' IST',
          },
        },
        { upsert: true },
      )
    })
  }
  if (process.env.SMTP_USER)
    await run(await Notice.find({ sentAt: null }).limit(20), async (n) => {
      const user = await User.findById(n.user)
      await sendEmail({
        to: user.email,
        subject: 'RentRide update',
        html: '<p>' + n.message + '</p>',
      })
      await Notice.updateOne({ _id: n._id }, { sentAt: new Date() })
    })
}
router.startJobs = () => {
  let busy = false
  const timer = setInterval(async () => {
    if (busy) return
    busy = true
    try {
      await processJobs()
    } catch (e) {
      console.error('Job queue unavailable', e.name)
    } finally {
      busy = false
    }
  }, 30000)
  timer.unref()
}
module.exports = router
