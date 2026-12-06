export const HOUSE_NAME = "";

export const GUIDES = {
  bills: [
    "The admin sends each tenant a bill. A notification appears and the bill shows on the Bill page.",
    "A bill lists rent, water, electricity and other charges, the total, and the due date.",
    "Tap a bill card to read the full message.",
    "To pay, send the money to the admin, then tap Send payment proof on the bill and enter the payment method, the reference number, the amount and a screenshot of the receipt.",
    "The admin reviews the proof. When approved, the bill is marked Paid. If the proof is rejected, the tenant can send a new one from the same bill.",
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

export const HOUSE_RULES = [];

export const CONTACT = "";

export function buildKnowledge() {
  const list = (items) => items.map((t) => `- ${t}`).join("\n");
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