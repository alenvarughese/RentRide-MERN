const express = require('express')
const cors = require('cors')
const dotenv = require('dotenv')
const connectDB = require('./config/db')

dotenv.config()
const payments = require('./routes/payments')
const limit = require('express-rate-limit')
const { Audit } = require('./models/Operations')

const app = express()

// Middleware
app.use(
  cors({
    origin: process.env.CLIENT_URL || 'http://localhost:5173',
    credentials: true,
  }),
)
app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS || 0))
app.use(
  require('helmet')({ crossOriginResourcePolicy: { policy: 'cross-origin' } }),
)
app.post(
  '/api/payments/webhook',
  express.raw({ type: 'application/json' }),
  payments.webhook,
)
app.use(express.json({ limit: '128kb' }))
app.use('/uploads/vehicles', express.static('uploads/vehicles'))
const throttle = limit({
  windowMs: 15 * 60000,
  limit: 20,
  skipSuccessfulRequests: true,
})
app.use(
  [
    '/api/auth/login',
    '/api/auth/register',
    '/api/auth/forgotpassword',
    '/api/auth/resetpassword',
    '/api/bookings/:id/status',
  ],
  throttle,
)
app.use((req, res, next) => {
  if (req.method !== 'GET')
    res.once('finish', () => {
      if (req.user?.role === 'admin' && res.statusCode < 300)
        Audit.create({
          actor: req.user._id,
          action: req.method + ' ' + req.originalUrl.split('?')[0],
          current: req.body?.status,
          reason: req.body?.reason,
        }).catch(() => console.error('Audit write failed'))
    })
  next()
})
app.use('/api/operations', require('./routes/operations'))
app.use('/api/support', require('./routes/support'))
// Routes
app.use('/api/auth', require('./routes/auth'))
app.use('/api/vehicles', require('./routes/vehicles'))
app.use('/api/bookings', require('./routes/bookings'))
app.use('/api/users', require('./routes/users'))
app.use('/api/payments', require('./routes/payments'))
app.use('/api/reviews', require('./routes/reviews'))
app.use('/api/coupons', require('./routes/coupons'))

// Root route
app.get('/', (req, res) => res.send('🚀 RentRide API is running...'))

app.get('/api/ready', async (req, res) => {
  try {
    const db = require('mongoose').connection
    if (db.readyState !== 1) return res.sendStatus(503)
    const topology = await db.db.admin().command({ hello: 1 })
    if (!topology.setName && topology.msg !== 'isdbgrid')
      return res.sendStatus(503)
    res.json({ status: 'ready' })
  } catch {
    return res.sendStatus(503)
  }
})
// Health check
app.get('/api/health', (req, res) =>
  res.json({ status: 'ok', timestamp: new Date() }),
)

// Error handler
app.use((err, req, res, next) => {
  const status = err.status >= 400 && err.status <= 599 ? err.status : 500
  if (status >= 500) console.error(err.name)
  res.status(status).json({
    success: false,
    message: status < 500 ? err.message : 'Server error',
  })
})

const PORT = process.env.PORT || 5000
module.exports = app
if (require.main === module)
  connectDB().then(async () => {
    await Promise.all(
      Object.values(require('mongoose').models).map((m) => m.init()),
    )
    payments.startJobs()
    app.listen(PORT, () => console.log('RentRide listening', PORT))
  })
