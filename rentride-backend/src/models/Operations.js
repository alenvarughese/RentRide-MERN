const { Schema, model } = require('mongoose')
const ref = Schema.Types.ObjectId
const record = (name, fields) =>
  model(name, new Schema(fields, { timestamps: true }))
exports.Refund = record('Refund', {
  booking: { type: ref, unique: true },
  intent: String,
  amount: Number,
  kind: String,
  status: String,
  providerId: String,
  attempts: { type: Number, default: 0 },
  lastAttempt: Date,
})
exports.Event = record('PaymentEvent', {
  key: { type: String, unique: true },
  booking: ref,
})
exports.Ledger = record('LoyaltyEntry', {
  booking: ref,
  user: ref,
  points: Number,
  action: String,
})
exports.Ticket = record('Ticket', {
  name: String,
  email: String,
  subject: String,
  message: String,
  status: { type: String, default: 'open' },
  reply: String,
  user: ref,
})
exports.Audit = record('AdminLog', {
  actor: ref,
  action: String,
  entity: String,
  reason: String,
  previous: String,
  current: String,
})
exports.Document = record('LicenseDocument', {
  user: { type: ref, unique: true },
  bytes: Buffer,
  mime: String,
})
exports.Notice = record('Notice', {
  booking: ref,
  user: ref,
  message: String,
  sentAt: Date,
  key: { type: String, unique: true },
})
exports.ServiceWindow = record('ServiceWindow', {
  vehicle: ref,
  start: Date,
  end: Date,
  reason: String,
  actor: ref,
})
exports.Photo = record('InspectionPhoto', {
  booking: ref,
  phase: String,
  bytes: { type: Buffer, select: false },
  mime: String,
  actor: ref,
})
