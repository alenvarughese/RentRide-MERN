const HOUR = 3600000
const buffer = Number(process.env.TURNAROUND_MINUTES ?? 30) * 60000
if (!Number.isFinite(buffer) || buffer < 0) throw Error('Invalid turnaround')
function check(ok, message, status = 400) {
  if (!ok) throw Object.assign(new Error(message), { status })
}
function instant(date, time) {
  check(
    typeof date === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(date) &&
      typeof time === 'string' &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(time),
    'Invalid date or time',
  )
  const day = new Date(date)
  check(
    Number.isFinite(+day) && day.toISOString().startsWith(date),
    'Invalid calendar date',
  )
  return new Date(date + 'T' + time + ':00+05:30')
}
function interval(input, now = Date.now()) {
  const pickupAt = instant(input.pickupDate, input.pickupTime),
    returnAt = instant(input.returnDate, input.returnTime)
  check(+pickupAt > now, 'Select a future pickup in IST')
  check(returnAt - pickupAt >= 4 * HOUR, 'Minimum rental is four hours')
  check(returnAt - pickupAt <= 90 * 24 * HOUR, 'Maximum rental is 90 days')
  return { pickupAt, returnAt }
}
function times(b) {
  const legacy = (d, t) => instant(new Date(d).toISOString().slice(0, 10), t)
  return {
    start: b.pickupAt || legacy(b.pickupDate, b.pickupTime),
    end: b.returnAt || legacy(b.returnDate, b.returnTime),
  }
}
const overlaps = ({ start, end }, { pickupAt, returnAt }) =>
  +start < +returnAt + buffer && +end + buffer > +pickupAt
function eligible(v, period) {
  return (
    v &&
    !v.deletedAt &&
    ['available', 'rented'].includes(v.status) &&
    (v.available || v.status === 'rented') &&
    ['nextServiceDate', 'insuranceExpiry', 'pucExpiry'].every(
      (k) =>
        !v.maintenanceStatus?.[k] ||
        +new Date(v.maintenanceStatus[k]) >= +period.returnAt,
    )
  )
}
const prices = {
  gps: 199,
  insurance_plus: 499,
  driver: 1499,
  child_seat: 149,
  helmet: 99,
  carrier: 249,
}
function quote(v, p, input, coupon, balance = 0) {
  const hours = Math.ceil((p.returnAt - p.pickupAt) / HOUR),
    days = Math.ceil(hours / 24)
  check(v.pricePerDay > 0 && v.pricePerHour > 0, 'Missing rental rates')
  const basePrice =
    Math.floor(hours / 24) * v.pricePerDay +
    Math.min(v.pricePerDay, (hours % 24) * v.pricePerHour)
  const weekend = [0, 6].includes(new Date(+p.pickupAt + 19800000).getUTCDay())
  const vehicleCost = Math.round(
    basePrice * (1 + (weekend ? v.weekendPercent || 0 : 0) / 100),
  )
  const selectedAddons = input.selectedAddons ?? []
  check(
    Array.isArray(selectedAddons) &&
      selectedAddons.every(
        (k) => typeof k === 'string' && Object.hasOwn(prices, k),
      ) &&
      new Set(selectedAddons).size === selectedAddons.length,
    'Invalid extras',
  )
  const addonCost = selectedAddons.reduce((a, k) => a + prices[k] * days, 0)
  const taxes = Math.round((vehicleCost + addonCost) * 0.18),
    subtotal = vehicleCost + addonCost + taxes
  let discount = 0
  if (input.promoCode) {
    check(
      coupon?.isActive &&
        coupon.expiryDate > Date.now() &&
        coupon.usedCount < coupon.usageLimit &&
        subtotal >= coupon.minBookingAmount,
      'Coupon unavailable',
    )
    discount = Math.min(
      subtotal,
      Math.round(
        coupon.discountType === 'percentage'
          ? (subtotal * coupon.discountAmount) / 100
          : coupon.discountAmount,
      ),
    )
    check(discount >= 0, 'Invalid coupon')
  }
  const pointsRedeemed = input.usePoints ?? 0
  check(
    Number.isSafeInteger(pointsRedeemed) &&
      pointsRedeemed >= 0 &&
      pointsRedeemed <= Math.min(balance, subtotal - discount),
    'Invalid points balance',
  )
  const deposit = 5000,
    totalAmount = subtotal - discount - pointsRedeemed + deposit
  check(
    Number.isSafeInteger(totalAmount * 100) && totalAmount >= deposit,
    'Invalid quote',
  )
  return {
    ...p,
    hours,
    days,
    selectedAddons,
    vehicleCost,
    addonCost,
    taxes,
    deposit,
    totalAmount,
    discount,
    pointsRedeemed,
    promoCode: coupon?.code,
  }
}
const transitions = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['active', 'cancelled', 'no-show'],
  active: ['returned', 'overdue'],
  overdue: ['returned'],
  returned: ['inspection'],
  inspection: ['completed'],
  held: ['cancelled'],
}
function refundAmount(b, admin, now = Date.now()) {
  if (b.paymentStatus !== 'paid') return 0
  const hours = (times(b).start - now) / HOUR
  const rate =
    admin || hours >= 24 ? 1 : hours >= 12 ? 0.75 : hours >= 6 ? 0.5 : 0.25
  return Math.round((b.totalAmount - b.deposit) * rate) + b.deposit
}
module.exports = {
  instant,
  check,
  times,
  buffer,
  interval,
  eligible,
  overlaps,
  quote,
  transitions,
  refundAmount,
}
