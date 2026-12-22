const { test } = require('node:test')
const assert = require('node:assert/strict')
const rules = require('../src/services/rules')
const rate = { pricePerDay: 4999, pricePerHour: 299 }
const input = {
  pickupDate: '2035-05-10',
  returnDate: '2035-05-10',
  pickupTime: '08:00',
  returnTime: '12:00',
}
const p = rules.interval(input, 0)
test('IST and invalid calendar, time, minimum, past and maximum duration', () => {
  assert.equal(p.pickupAt.toISOString(), '2035-05-10T02:30:00.000Z')
  for (const fields of [
    { returnTime: '07:00' },
    { returnTime: '08:00' },
    { returnTime: '11:59' },
    { pickupTime: '24:00' },
    { pickupDate: '2035-02-30' },
    { returnDate: '2036-01-01' },
  ])
    assert.throws(() => rules.interval({ ...input, ...fields }, 0))
  assert.throws(() => rules.interval(input, +p.pickupAt))
})
test('server prices hourly, cap, mixed days, tax, extras and rejects negative points', () => {
  for (const [hours, cost] of [
    [4, 1196],
    [6, 1794],
    [20, 4999],
    [24, 4999],
    [26, 5597],
  ]) {
    const q = rules.quote(
      rate,
      { ...p, returnAt: new Date(+p.pickupAt + hours * 3600000) },
      { totalAmount: 1 },
    )
    assert.equal(q.vehicleCost, cost)
    assert.equal(q.totalAmount, cost + Math.round(cost * 0.18) + 5000)
  }
  for (const fields of [
    { selectedAddons: ['gps', 'gps'] },
    { selectedAddons: ['fake'] },
    { usePoints: -1 },
    { usePoints: 1 },
    { promoCode: 'fake' },
  ])
    assert.throws(() => rules.quote(rate, p, fields))
})
test('turnaround boundaries and partial overlap', () => {
  const start = new Date(+p.pickupAt - 3600000)
  for (const [offset, expected] of [
    [-rules.buffer, false],
    [1 - rules.buffer, true],
    [1, true],
  ])
    assert.equal(
      rules.overlaps({ start, end: new Date(+p.pickupAt + offset) }, p),
      expected,
    )
})
test('cancellation tiers always preserve deposit', () => {
  for (const [hours, refund] of [
    [24, 6000],
    [12, 5750],
    [6, 5500],
    [1, 5250],
  ])
    assert.equal(
      rules.refundAmount(
        { ...p, totalAmount: 6000, deposit: 5000, paymentStatus: 'paid' },
        false,
        +p.pickupAt - hours * 3600000,
      ),
      refund,
    )
})
test('offline Stripe simulation with a real MongoDB replica set', async (t) => {
  const { MongoMemoryReplSet } = require('mongodb-memory-server-core')
  const mongo = await MongoMemoryReplSet.create({
    replSet: {
      count: 1,
      args: ['--wiredTigerCacheSizeGB', '0.3', '--nounixsocket'],
    },
  })
  const db = require('mongoose')
  t.after(async () => {
    await db.disconnect()
    await mongo.stop()
  })
  process.env.JWT_SECRET = require('crypto').randomUUID()
  process.env.STRIPE_SECRET_KEY = 'sk_test_local'
  process.env.STRIPE_WEBHOOK_SECRET = 'local_only'
  const app = require('../src/server'),
    request = require('supertest')(app)
  const User = db.model('User'),
    Vehicle = db.model('Vehicle'),
    Booking = db.model('Booking')
  const { hold, paid, expire, change } = require('../src/services/rentals')
  await db.connect(mongo.getUri())
  await Promise.all(Object.values(db.models).map((m) => m.init()))
  const u = await User.create({
    name: 'Demo',
    email: 'fixture@gmail.com',
    phone: '1234567890',
    password: 'local-test-only',
    isVerified: 'verified',emailVerifiedAt:new Date(),
    loyaltyPoints: 100,
  })
  const v = await Vehicle.create({
    ...rate,
    name: 'Fleet',
    brand: 'Brand',
    model: 'Model',
    year: 2025,
    type: 'car',
    seats: 5,
    transmission: 'Automatic',
    fuelType: 'Electric',
    location: 'Mumbai',
  })
  const data = {
    ...input,
    vehicleId: v.id,
    usePoints: 100,
    expectedTotal: 6311,
  }
  const token = 'Bearer ' + u.getSignedJwtToken()
  await request
    .get('/api/bookings/admin/analytics')
    .set('Authorization', token)
    .expect(403)
  await request.post('/api/bookings').set('Authorization', token).expect(410)
  await request.post('/api/payments/webhook').send({}).expect(400)
  await request
    .post('/api/support')
    .send({
      name: 'Test',
      subject: 'Enquiry',
      email: 'test@example.org',
      message: 'Help',
    })
    .expect(201)
  await request
    .post('/api/payments/quote')
    .set('Authorization', token)
    .send(data)
    .expect(200)
  const attempts = await Promise.allSettled([
    hold(data, u.id),
    hold(data, u.id),
  ])
  const success = attempts.filter((a) => a.status === 'fulfilled')
  assert.equal(
    success.length,
    1,
    attempts.map((a) => a.reason?.message).join(','),
  )
  const b = success[0].value
  const cs = {
    payment_status: 'paid',
    payment_intent: 'pi_fixture',
    amount_total: 631100,
    currency: 'inr',
    id: 'cs_fixture',
    metadata: { booking: b.id, user: u.id },
  }
  await assert.rejects(paid({ ...cs, amount_total: 1 }))
  const payload = JSON.stringify({
    type: 'checkout.session.completed',
    data: { object: cs },
  })
  const signature = require('stripe')(
    'sk_test_local',
  ).webhooks.generateTestHeaderString({
    payload,
    secret: process.env.STRIPE_WEBHOOK_SECRET,
  })
  await request
    .post('/api/payments/webhook')
    .set('stripe-signature', signature)
    .type('json')
    .send(payload)
    .expect(200)
  assert.equal((await paid(cs)).status, 'confirmed')
  assert.equal(await Booking.countDocuments(), 1)
  assert.equal((await Vehicle.findById(v.id)).available, true)
  await assert.rejects(
    change(b.id, { status: 'completed' }, { role: 'admin', _id: u._id }),
  )
  await change(b.id, { status: 'cancelled', expectedRefund: 6311 }, u)
  assert.equal((await User.findById(u.id)).loyaltyPoints, 100)
  assert.equal(await db.model('Refund').countDocuments(), 1)
  const second = await hold(data, u.id)
  await expire(second.id)
  await expire(second.id)
  assert.equal((await User.findById(u.id)).loyaltyPoints, 100)
  assert.equal(
    (
      await paid({
        ...cs,
        id: 'cs_late',
        payment_intent: 'pi_late',
        metadata: { ...cs.metadata, booking: second.id },
      })
    ).status,
    'refund-review',
  )
  assert.equal(await db.model('Refund').countDocuments(), 2)
})
