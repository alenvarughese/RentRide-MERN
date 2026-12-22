const express = require('express')
const router = express.Router()
const crypto = require('crypto')
const User = require('../models/User')
const { protect } = require('../middleware/auth')
const { TOTP } = require('otpauth')
const limit = require('express-rate-limit')
const sendEmail = require('../utils/sendEmail')

const digest = (code) =>
  crypto.createHmac('sha256', process.env.JWT_SECRET).update(code).digest('hex')
router.post(
  '/email-code',
  protect,
  limit({ limit: 4, windowMs: 15 * 60000 }),
  async (req, res, next) => {
    try {
      const code = String(crypto.randomInt(100000, 1000000))
      await User.updateOne(
        { _id: req.user.id },
        {
          emailCode: digest(code),
          emailExpires: new Date(Date.now() + 600000),
        },
      )
      await sendEmail({
        to: req.user.email,
        subject: 'Verify your RentRide email',
        html:
          'Your verification code is ' + code + '. It expires in 10 minutes.',
      })
      res.sendStatus(204)
    } catch (err) {
      next(err)
    }
  },
)
router.post(
  '/verify-email',
  protect,
  limit({ limit: 8, windowMs: 15 * 60000 }),
  async (req, res, next) => {
    try {
      const result = await User.updateOne(
        {
          _id: req.user.id,
          emailCode: digest(String(req.body.code)),
          emailExpires: { $gt: new Date() },
        },
        {
          $set: { emailVerifiedAt: new Date() },
          $unset: { emailCode: 1, emailExpires: 1 },
        },
      )
      if (!result.modifiedCount)
        return res.status(400).json({ message: 'Invalid or expired code' })
      res.sendStatus(204)
    } catch (err) {
      next(err)
    }
  },
)
// @POST /api/auth/register
router.post('/register', async (req, res) => {
  try {
    const { name, email, phone, password, referredBy } = req.body

    // Explicit Validation
    if (!name || !email || !phone || !password) {
      return res
        .status(400)
        .json({ success: false, message: 'Please provide all required fields' })
    }
    if (
      typeof password !== 'string' ||
      password.length < 10 ||
      Buffer.byteLength(password) > 72
    ) {
      return res
        .status(400)
        .json({
          success: false,
          message: 'Password must be 10 characters or more, up to 72 bytes',
        })
    }
    const emailRegex = /^\w+([\.-]?\w+)*@gmail\.com$/
    if (!emailRegex.test(email)) {
      return res
        .status(400)
        .json({ success: false, message: 'Only Gmail addresses are allowed' })
    }
    if (!/^[0-9]{10}$/.test(phone)) {
      return res
        .status(400)
        .json({
          success: false,
          message: 'Phone number must be exactly 10 digits',
        })
    }

    const exists = await User.findOne({ email })
    if (exists)
      return res
        .status(400)
        .json({ success: false, message: 'Email already registered' })

    const user = await User.create({ name, email, phone, password, referredBy })
    const token = user.getSignedJwtToken()

    // Send welcome email (non-blocking)
    sendEmail({
      to: user.email,
      subject: '🚗 Welcome to RentRide!',
      html: sendEmail.welcomeTemplate({ name: user.name }),
    }).catch((err) => console.error('Welcome email error:', err.message))

    res
      .status(201)
      .json({
        success: true,
        token,
        user: {
          _id: user._id,
          name: user.name,
          email: user.email,
          role: user.role,
        },
      })
  } catch (err) {
    res.status(500).json({ success: false, message: err.message })
  }
})

// @POST /api/auth/login
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body
    if (
      typeof email !== 'string' ||
      typeof password !== 'string' ||
      !email ||
      !password
    )
      return res
        .status(400)
        .json({ success: false, message: 'Email and password required' })
    const user = await User.findOne({ email, deletedAt: null }).select(
      '+password',
    )
    if (!user || !(await user.matchPassword(password))) {
      return res
        .status(401)
        .json({ success: false, message: 'Invalid credentials' })
    }
    if (
      user.role === 'admin' &&
      (process.env.NODE_ENV === 'production' || process.env.ADMIN_TOTP_SECRETS)
    ) {
      const secret = JSON.parse(process.env.ADMIN_TOTP_SECRETS || '{}')[user.id]
      if (!secret)
        return res
          .status(503)
          .json({ message: 'Administrator MFA enrollment required' })
      if (!req.body.code)
        return res
          .status(401)
          .json({ mfa: true, message: 'Enter your authenticator code' })
      const timestamp = Date.now()
      const delta = new TOTP({ secret }).validate({
        token: String(req.body.code),
        timestamp,
        window: 1,
      })
      if (delta === null)
        return res.status(401).json({ message: 'Invalid authenticator code' })
      const step = Math.floor(timestamp / 30000) + delta
      const updated = await User.updateOne(
        {
          _id: user.id,
          $or: [{ lastTotp: null }, { lastTotp: { $lt: step } }],
        },
        { $set: { lastTotp: step } },
      )
      if (!updated.modifiedCount)
        return res
          .status(401)
          .json({ message: 'Use a fresh authenticator code' })
    }
    const token = user.getSignedJwtToken()
    res.json({
      success: true,
      token,
      user: {
        _id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
    })
  } catch (err) {
    res.status(500).json({ success: false, message: err.message })
  }
})

// @GET /api/auth/profile
router.get('/profile', protect, async (req, res) => {
  res.json({ success: true, user: req.user })
})

// @POST /api/auth/forgotpassword
router.post('/forgotpassword', async (req, res) => {
  try {
    const { email } = req.body
    if (typeof email !== 'string' || !email)
      return res
        .status(400)
        .json({ success: false, message: 'Please provide your email' })

    const user = await User.findOne({ email })
    // Always respond with the same message to prevent email enumeration
    if (!user) {
      return res.json({
        success: true,
        message: 'If that email is registered, you will receive a reset link.',
      })
    }

    const resetToken = user.getResetPasswordToken()
    await user.save({ validateBeforeSave: false })

    const resetUrl = `${process.env.CLIENT_URL}/reset-password/${resetToken}`

    await sendEmail({
      to: user.email,
      subject: 'RentRide — Password Reset Request',
      html: sendEmail.resetPasswordTemplate({ name: user.name, resetUrl }),
    })

    res.json({
      success: true,
      message: 'If that email is registered, you will receive a reset link.',
    })
  } catch (err) {
    // If email sending fails, clear the token to allow retry
    try {
      const user = await User.findOne({ email: req.body.email })
      if (user) {
        user.resetPasswordToken = undefined
        user.resetPasswordExpire = undefined
        await user.save({ validateBeforeSave: false })
      }
    } catch (_) {}
    console.error('Forgot password error:', err.message)
    res
      .status(500)
      .json({
        success: false,
        message: 'Email could not be sent. Please try again later.',
      })
  }
})

// @POST /api/auth/resetpassword/:token
router.post('/resetpassword/:token', async (req, res) => {
  try {
    const { password } = req.body
    if (
      !password ||
      typeof password !== 'string' ||
      password.length < 10 ||
      Buffer.byteLength(password) > 72
    ) {
      return res
        .status(400)
        .json({
          success: false,
          message: 'Password must be 10 characters or more, up to 72 bytes',
        })
    }

    const hashedToken = crypto
      .createHash('sha256')
      .update(req.params.token)
      .digest('hex')

    const user = await User.findOne({
      resetPasswordToken: hashedToken,
      resetPasswordExpire: { $gt: Date.now() },
    })

    if (!user) {
      return res
        .status(400)
        .json({
          success: false,
          message: 'Invalid or expired password reset link',
        })
    }

    user.password = password
    user.sessionVersion += 1
    user.resetPasswordToken = undefined
    user.resetPasswordExpire = undefined
    await user.save()
    res.json({ success: true, message: 'Password reset. Sign in again.' })
  } catch (err) {
    res.status(500).json({ success: false, message: err.message })
  }
})

module.exports = router
