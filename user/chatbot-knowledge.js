export const HOUSE_NAME = "";

export const GUIDES = {
  bills: [
    "The admin sends each tenant a bill. A notification appears and the bill shows on the Bill page.",
    "A bill lists rent, water, electricity and other charges, the total, and the due date.",
    "A bill is overdue when it is still unpaid after its due date.",
    "The admin can also send a private notice, for example a payment reminder. It shows in the tenant's notifications.",
    "Tap a bill card to read the full message.",
    "To pay, send the money to the admin, then tap Send payment proof on the bill and enter the payment method, the reference number, the amount and a screenshot of the receipt.",
    "The admin reviews the proof. While waiting, the proof is Pending. When approved, the bill is marked Paid. If the proof is rejected, the tenant can send a new one from the same bill.",
    "Cash payments are recorded by the admin directly.",
  ],
  reservations: [
    "Open Available Rooms to see every room, its floor, bed type and status.",
    "Tap Reserve on an available room. The request is sent to the admin as Pending.",
    "The admin confirms or rejects the request, and a notification tells the tenant the result.",
    "A double deck room shows how many beds are taken, for example Occupied 1/2.",
  ],
  gate: [
    "Open Scan Gate and scan the gate QR code to log your time in when you arrive and your time out when you leave.",
  ],
  announcements: [
    "Open Announcements to read notices from the landlord, such as meetings or schedules. A badge shows how many are new.",
  ],
  repairs: [
    "Open Repair Request, write a short title and describe the problem, then submit.",
    "The admin reviews the request and confirms or rejects it. A notification tells the tenant the result.",
    "For emergencies such as a gas smell, fire, sparking wires or flooding, tell the admin in person right away instead of waiting for the app.",
  ],
};

export const HOUSE_RULES = [
  "Curfew is 10:00 PM. The main gate and front door will be locked at 10:00 PM sharp; notify management in advance if you will be arriving late.",
  "Must observe CLAYGO (Clean As You Go). Wash your dishes, wipe counters, and clean the kitchen, dining area, and bathroom immediately after every use.",
  "Visitors are allowed from 8:00 AM to 8:00 PM only. Guests must stay in the common area, log in at the entrance, and leave before 8:00 PM (overnight stays are not allowed).",
  "Observe quiet hours from 10:00 PM to 6:00 AM. Keep voices, music, and calls low so other boarders can sleep or study.",
  "Unplug appliances and turn off lights/fans when leaving. Conserve water and electricity at all times, and declare any extra high-wattage appliances to management.",
  "Segregate trash properly. Throw waste in the designated bins and never flush tissues, wipes, or sanitary items down the toilet.",
  "Keep your room and bed space clean. Do not leave food out to prevent ants and pests, and keep valuables locked inside your cabinet.",
  "No smoking, vaping, alcohol, or illegal substances. These are strictly prohibited anywhere inside the boarding house premises.",
  "Pay rent and utility bills on or before the due date. Inform management at least 30 days in advance if you plan to move out.",
  "Report damages or leaks immediately. Submit a repair request right away for broken faucets, clogged drains, or electrical issues; tenants are liable for any intentional damage to property.",
];

export const CONTACT = "";

export function buildKnowledge() {
  const list = (items) => items.map((t, i) => `${i + 1}. ${t}`).join("\n");
  return [
    HOUSE_NAME ? `Boarding house: ${HOUSE_NAME}` : "",
    "HOW BILLS WORK:\n" + list(GUIDES.bills),
    "HOW RESERVATIONS WORK:\n" + list(GUIDES.reservations),
    "HOW REPAIR REQUESTS WORK:\n" + list(GUIDES.repairs),
    "GATE TIME IN AND OUT:\n" + list(GUIDES.gate),
    "ANNOUNCEMENTS:\n" + list(GUIDES.announcements),
    "HOUSE RULES:\n" + (HOUSE_RULES.length ? list(HOUSE_RULES) : "(The house rules have not been added yet.)"),
    "ADMIN CONTACT:\n" + (CONTACT || "(Not provided.)"),
  ].filter(Boolean).join("\n\n");
}