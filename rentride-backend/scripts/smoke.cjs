const req = require('module').createRequire(process.cwd() + '/package.json')
const { chromium } = require('playwright-core')
const { MongoMemoryReplSet } = req('mongodb-memory-server-core')
;(async () => {
  const mongo = await MongoMemoryReplSet.create({
    replSet: {
      count: 1,
      args: ['--wiredTigerCacheSizeGB', '0.3', '--nounixsocket'],
    },
  })
  process.env.JWT_SECRET = require('crypto').randomUUID()
  process.env.CLIENT_URL = 'http://localhost:5199'
  const app = req('./src/server'),
    db = req('mongoose')
  await db.connect(mongo.getUri())
  const api = app.listen(5000, '127.0.0.1')
  const express = req('express'),
    site = express(),
    root = require('path').resolve('../rentride/dist')
  site.use(express.static(root))
  site.get('*', (q, r) => r.sendFile(root + '/index.html'))
  const web = site.listen(5199, '127.0.0.1')
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN,
    headless: true,
  })
  try {
    const v = await db
      .model('Vehicle')
      .create({
        name: 'Fixture sedan',
        brand: 'Brand',
        model: 'Model',
        year: 2025,
        type: 'car',
        seats: 5,
        transmission: 'Automatic',
        fuelType: 'Electric',
        location: 'Mumbai',
        pricePerDay: 4999,
        pricePerHour: 299,
      })
    for (const role of ['user', 'admin']) {
      const u = await db
        .model('User')
        .create({
          name: 'Fixture',
          email: role + '@gmail.com',
          phone: '1234567890',
          password: 'test-only',
          role,
          isVerified: 'verified',
        })
      if (role === 'user') {
        const { hold, paid } = req('./src/services/rentals')
        await db
          .model('User')
          .updateOne({ _id: u.id }, { emailVerifiedAt: new Date() })
        const row = await hold(
          {
            vehicleId: v.id,
            pickupDate: '2035-05-15',
            returnDate: '2035-05-15',
            pickupTime: '08:00',
            returnTime: '12:00',
            expectedTotal: 6411,
          },
          u.id,
        )
        await paid({
          id: 'cs_test',
          payment_status: 'paid',
          payment_intent: 'pi_test',
          amount_total: 641100,
          currency: 'inr',
          metadata: { user: u.id, booking: row.id },
        })
      }
      const page = await browser.newPage({
        viewport:
          role === 'user'
            ? { width: 390, height: 844 }
            : { width: 1366, height: 850 },
      })
      page.setDefaultTimeout(7000)
      await page.addInitScript(
        (token) => localStorage.setItem('rentride_token', token),
        u.getSignedJwtToken(),
      )
      await page.route('**/*', (r) =>
        new URL(r.request().url()).hostname === 'localhost'
          ? r.continue()
          : r.abort(),
      )
      page.on('pageerror', (e) => {
        console.error('BROWSER ERROR', e.message)
        process.exitCode = 1
      })
      page.on('response', (r) => {
        if (r.status() >= 400) {
          process.exitCode = 1
          console.log('HTTP', r.status(), r.url().split('?')[0])
        }
      })
      const routes =
        role === 'user'
          ? [
              ['/', 'DRIVE'],
              ['/faq', 'Frequently'],
              ['/terms', 'Rental terms'],
              ['/insurance', 'Insurance information'],
              ['/privacy', 'Privacy'],
              ['/how-it-works', 'Choose a ride'],
              ['/contact', 'TOUCH'],
              ['/vehicles', 'Fixture sedan'],
              ['/vehicles/' + v.id, 'Book Now'],
              [
                '/booking/' +
                  v.id +
                  '?pickupDate=2035-05-10&returnDate=2035-05-10&pickupTime=08:00&returnTime=12:00',
                '1,196',
              ],
              ['/dashboard', 'Pickup code'],
            ]
          : [['/admin/dashboard', 'Analytics']]
      for (const [path, expected] of routes) {
        await page.goto('http://localhost:5199' + path, {
          waitUntil: 'domcontentloaded',
        })
        try {
          await page
            .getByText(expected, { exact: false })
            .first()
            .waitFor({ state: 'visible' })
        } catch {
          console.log(
            'MISSING',
            expected,
            (await page.locator('body').innerText()).slice(0, 250),
          )
          process.exitCode = 1
          continue
        }
        if (
          await page.evaluate(
            () => document.documentElement.scrollWidth > innerWidth,
          )
        ) {
          process.exitCode = 1
          console.log(
            await page.evaluate(() =>
              Array.from(document.querySelectorAll('*'))
                .filter((x) => x.getBoundingClientRect().right > innerWidth + 1)
                .slice(-6)
                .map((x) => [
                  x.tagName,
                  x.className,
                  x.getBoundingClientRect().right,
                ]),
            ),
          )
        }
        console.log(
          role,
          path.split('?')[0],
          await page.evaluate(() =>
            document.documentElement.scrollWidth > innerWidth
              ? 'OVERFLOW'
              : 'OK',
          ),
        )
      }
      if (role === 'admin')
        for (const label of [
          'All Bookings',
          'Users',
          'Cars Status',
          'Verification',
          'Discounts',
          'Support & refunds',
        ]) {
          await page.getByText(label, { exact: true }).first().click()
          if (label === 'Support & refunds')
            await page.getByText('Support tickets', { exact: true }).waitFor()
          console.log('tab', label)
        }
      if (role === 'admin') {
        await page.goto('http://localhost:5199/admin/vehicles/new')
        await page
          .getByText('Price per hour', { exact: false })
          .first()
          .waitFor()
        console.log('admin vehicle pricing OK')
      }
      await page.close()
    }
  } finally {
    await browser.close()
    web.close()
    api.close()
    await db.disconnect()
    await mongo.stop()
  }
})().catch((e) => {
  console.error(e.message)
  process.exit(1)
})
