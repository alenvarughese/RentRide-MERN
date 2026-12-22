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
test('weekend pickup adjustment uses IST calendar and defaults to zero', () => {
  const slot = rules.interval(
    {
      ...input,
      pickupDate: '2035-05-12',
      returnDate: '2035-05-12',
      pickupTime: '00:30',
      returnTime: '04:30',
    },
    0,
  )
  assert.equal(
    rules.quote({ ...rate, weekendPercent: 10 }, slot, {}).vehicleCost,
    1316,
  )
  assert.equal(rules.quote(rate, slot, {}).vehicleCost, 1196)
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
    isVerified: 'verified',
    emailVerifiedAt: new Date(),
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
  const admin = await User.create({
    name: 'Admin',
    email: 'adminfixture@gmail.com',
    phone: '1111111111',
    password: 'local-test-only',
    role: 'admin',
  })
  const bearer = 'Bearer ' + admin.getSignedJwtToken()
  await t.test('admin second factor and single use code', async () => {
    const { TOTP, Secret } = require('otpauth')
    const secret = new Secret()
    process.env.ADMIN_TOTP_SECRETS = JSON.stringify({
      [admin.id]: secret.base32,
    })
    const credentials = { email: admin.email, password: 'local-test-only' }
    await request.post('/api/auth/login').send(credentials).expect(401)
    credentials.code = new TOTP({ secret }).generate()
    await request.post('/api/auth/login').send(credentials).expect(200)
    await request.post('/api/auth/login').send(credentials).expect(401)
  })
  await t.test('private documents and support are restricted', async () => {
    await request.get('/api/support').set('Authorization', token).expect(403)
    await request.get('/api/users/' + u.id + '/license').expect(401)
    await request
      .post('/api/users/upload-license')
      .set('Authorization', token)
      .attach('license', Buffer.from('invalid'), 'test.png')
      .expect(400)
    await request.get('/api/support').set('Authorization', bearer).expect(200)
  })
  await t.test(
    'maintenance blocks checkout and dated fleet search',
    async () => {
      const url = '/api/operations/maintenance'
      const block = await request
        .post(url)
        .set('Authorization', bearer)
        .send({
          vehicle: v.id,
          from: '2035-05-10T10:00',
          to: '2035-05-10T11:00',
          reason: 'Service',
        })
        .expect(201)
      await assert.rejects(hold(data, u.id), /overlaps/)
      const fleet = await request.get('/api/vehicles').query(input).expect(200)
      assert.equal(fleet.body.total, 0)
      await request
        .delete(url + '/' + block.body._id)
        .set('Authorization', bearer)
        .expect(204)
    },
  )
  await t.test('coupon hold, release and redemption limits', async () => {
    const coupon = await db.model('Coupon').create({
      code: 'FIRST',
      discountType: 'fixed',
      discountAmount: 50,
      expiryDate: new Date('2035-05-01'),
      usageLimit: 1,
    })
    const row = await hold(
      { ...data, promoCode: 'FIRST', expectedTotal: 6261 },
      u.id,
    )
    assert.equal((await db.model('Coupon').findById(coupon.id)).usedCount, 1)
    await assert.rejects(
      hold(
        {
          ...data,
          promoCode: 'FIRST',
          pickupTime: '15:00',
          returnTime: '19:00',
          usePoints: 0,
          expectedTotal: 6361,
        },
        u.id,
      ),
      /Coupon unavailable/,
    )
    await expire(row.id)
    assert.equal((await db.model('Coupon').findById(coupon.id)).usedCount, 0)
  })
  await t.test(
    'pickup, paid extension, inspection, partial settlement and refund webhook',
    async () => {
      const current = await hold(
        { ...data, usePoints: 0, expectedTotal: 6411 },
        u.id,
      )
      await paid({
        ...cs,
        id: 'cs_current',
        payment_intent: 'pi_current',
        amount_total: 641100,
        metadata: { booking: current.id, user: u.id },
      })
      const b = await Booking.findById(current.id).select('+pickupCode')
      const clock = new Date(Date.now() + 86400000 + 19800000).toISOString()
      b.pickupAt = new Date(Date.now() - 3600000)
      b.returnAt = new Date(clock.slice(0, 16) + ':00+05:30')
      b.returnTime = clock.slice(11, 16)
      b.returnDate = clock.slice(0, 10)
      await b.save()
      const pickup = { status: 'active', odometer: 1, fuel: 90 }
      await assert.rejects(change(b.id, pickup, admin), /pickup code/)
      await change(b.id, { ...pickup, code: b.pickupCode }, admin)
      await assert.rejects(change(b.id, { status: 'cancelled' }, u))
      const end = new Date(+b.returnAt + 4 * 3600000 + 19800000).toISOString()
      const extra = await hold(
        {
          extend: b.id,
          returnDate: end.slice(0, 10),
          returnTime: end.slice(11, 16),
          expectedTotal: 1411,
        },
        u.id,
      )
      assert.equal(extra.deposit, 0)
      await paid({
        ...cs,
        id: 'cs_extend',
        payment_intent: 'pi_extend',
        amount_total: 141100,
        metadata: { booking: extra.id, user: u.id },
      })
      assert.equal((await Booking.findById(b.id)).extensionTotal, 1411)
      await change(b.id, { status: 'returned', odometer: 90, fuel: 80 }, admin)
      await change(b.id, { status: 'inspection' }, admin)
      await change(
        b.id,
        { status: 'completed', deduction: 250, reason: 'Cleaning' },
        admin,
      )
      await assert.rejects(
        change(b.id, { status: 'completed', deduction: 0 }, admin),
      )
      const refund = await db.model('Refund').findOne({ booking: b.id })
      assert.equal(refund.amount, 4750)
      const payload = JSON.stringify({
        type: 'refund.updated',
        data: {
          object: {
            id: 're_fixture',
            metadata: { record: refund.id },
            amount: 475000,
            currency: 'inr',
            payment_intent: 'pi_current',
            status: 'succeeded',
          },
        },
      })
      const signature = require('stripe')(
        'sk_test_local',
      ).webhooks.generateTestHeaderString({
        payload,
        secret: process.env.STRIPE_WEBHOOK_SECRET,
      })
      for (let i = 0; i < 2; i++)
        await request
          .post('/api/payments/webhook')
          .set('stripe-signature', signature)
          .type('json')
          .send(payload)
          .expect(200)
      assert.equal(
        (await Booking.findById(b.id)).paymentStatus,
        'partial_refund',
      )
      assert.equal((await Vehicle.findById(v.id)).status, 'available')
      await request
        .get('/api/bookings/' + b.bookingId + '/invoice')
        .set('Authorization', token)
        .expect(200)
    },
  )
})
