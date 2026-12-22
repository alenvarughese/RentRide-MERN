import { Link } from 'react-router-dom'
export const guides = {
  faq: [
    'Frequently asked questions',
    [
      'How long can I rent?',
      'Choose four hours to 90 days. All rental times use India Standard Time.',
    ],
    [
      'Can I book another slot on the same day?',
      'Yes, if it leaves enough time for preparation. Checkout verifies the exact interval.',
    ],
    [
      'What if I close checkout?',
      'An unpaid reservation releases automatically within about 15 minutes. Your dashboard shows its status.',
    ],
  ],
  'how-it-works': [
    'How it works',
    [
      'Choose a ride',
      'Search by location and select the pickup and return times. Upload a JPEG or PNG driving licence in your dashboard for review.',
    ],
    [
      'Review and pay',
      'Check extras and the refundable deposit. Complete card payment within the reservation window.',
    ],
    [
      'Pickup and return',
      'Share your pickup code only with staff at handover. Record fuel and mileage together. After return, staff inspect the vehicle and settle the deposit.',
    ],
  ],
  terms: [
    'Rental terms',
    [
      'Eligibility and payment',
      'Verification is required. The final quote includes rental, extras, applicable taxes and the refundable deposit. Payment confirms a valid reservation.',
    ],
    [
      'Rental conditions',
      'Collect and return the vehicle at the agreed location and time. Contact support before any change. Report damage or incidents immediately when safe.',
    ],
    [
      'Cancellations',
      'See the cancellation policy and review the refund estimate before cancelling.',
    ],
  ],
  privacy: [
    'Privacy',
    [
      'Information used',
      'We process contact details, licence documents, bookings, payment references and support enquiries to verify eligibility and manage rentals. Stripe processes card details.',
    ],
    [
      'Access and requests',
      'Licence images require authenticated access by the owner or a reviewer. Contact support to request a correction or deletion review. Do not include payment details in tickets.',
    ],
  ],
  insurance: [
    'Insurance information',
    [
      'Check coverage before travel',
      'Ask support for the vehicle-specific policy, exclusions, deductible and authorized drivers. Confirm the scope of any premium add-on before paying.',
    ],
    [
      'Incident reporting',
      'Prioritize safety and contact local emergency services when needed. Inform RentRide and retain the incident details for review.',
    ],
  ],
  cancellation: [
    'Cancellations and refunds',
    [
      'Before pickup',
      'The proposed rental refund schedule is 100% at least 24 hours before pickup, 75% from 12 hours, 50% from 6 hours and 25% closer to pickup. The deposit is returned separately from cancellation charges.',
    ],
    [
      'After pickup',
      'Contact support for early returns. For a no-show the deposit is returned. Track refund progress on the dashboard.',
    ],
  ],
  deposit: [
    'Deposit and return',
    [
      'Refundable deposit',
      'The quote includes ₹5,000. Staff record mileage and fuel at pickup and return. Ask about fuel, excess mileage and late fees before collection.',
    ],
    [
      'Inspection',
      'Deductions require a recorded reason. Review your settlement and contact support to dispute any charge.',
    ],
  ],
}
export default function Guide({ slug }) {
  const [title, ...sections] = guides[slug]
  return (
    <main className="max-w-3xl mx-auto px-6 pt-36 pb-20 text-white">
      <h1 className="font-display text-5xl mb-10">{title}</h1>
      {sections.map(([q, a]) => (
        <section key={q} className="border-t border-dark-700 py-6">
          <h2 className="text-brand-400 font-heading text-xl mb-2">{q}</h2>
          <p className="text-dark-200 leading-relaxed">{a}</p>
        </section>
      ))}
      <nav className="flex flex-wrap gap-5 mt-8 text-brand-400">
        {Object.entries(guides).map(([path, [label]]) => (
          <Link key={path} to={'/' + path}>
            {label}
          </Link>
        ))}
        <Link to="/contact">Contact support</Link>
      </nav>
    </main>
  )
}
