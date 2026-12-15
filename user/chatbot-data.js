export const pesoText = (n) => "₱" + (Number(n) || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const safe = (v, n = 120) => String(v ?? "").replace(/[<>\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
export const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const formatDay = (d) => d.toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" });
export const dayText = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(String(iso || "")) ? formatDay(new Date(`${iso}T00:00:00`)) : "no date");
export const toDate = (ts) => (ts && typeof ts.toDate === "function" ? ts.toDate() : null);
export const stamp = (ts) => {
  const d = toDate(ts);
  return d ? formatDay(d) : "";
};
export const newest = (rows, key = "createdAt") => [...rows].sort((a, b) => (toDate(b[key])?.getTime() || 0) - (toDate(a[key])?.getTime() || 0));

export function tenantName(user, snapshot) {
  const profile = snapshot?.exists() ? snapshot.data() : {};
  const fromParts = [profile.firstName, profile.lastName].filter(Boolean).join(" ");
  return safe(profile.fullName || profile.name || fromParts || user.displayName || "", 60);
}

export function roomLine(rooms, uid) {
  if (!rooms) return "Room: could not be loaded";
  const mine = rooms.filter((r) => (r.tenants || []).some((t) => t.uid === uid));
  if (!mine.length) return "Room: no room is assigned to this tenant yet";
  return "Room: " + mine.map((r) => `${safe(r.name, 40)}${Number(r.rent) > 0 ? `, monthly rent ${pesoText(r.rent)}` : ""}`).join("; ");
}

export function reservationLines(reservations) {
  if (!reservations) return ["Reservations: could not be loaded"];
  const open = newest(reservations).filter((r) => r.status === "pending" || r.status === "confirmed").slice(0, 3);
  if (!open.length) return [];
  return ["Reservations: " + open.map((r) => `${safe(r.roomName, 40)} (${safe(r.status, 20)})`).join("; ")];
}

export const isOverdue = (bill, today) => bill.status !== "paid" && bill.dueDate && bill.dueDate < today;

export function billLine(bill, proofs, today) {
  const items = [["Rent", bill.rent], ["Water", bill.water], ["Electricity", bill.electricity], ["Other", bill.other]]
    .filter(([, value]) => Number(value) > 0)
    .map(([label, value]) => `${label} ${pesoText(value)}`)
    .join(", ");
  let late = "";
  if (isOverdue(bill, today)) {
    const days = Math.round((new Date(`${today}T00:00:00`) - new Date(`${bill.dueDate}T00:00:00`)) / 86400000);
    late = `, OVERDUE by ${days} day${days === 1 ? "" : "s"}`;
  }
  const proof = (proofs || []).filter((p) => p.billId === bill.id).map((p) => safe(p.status, 20));
  return `- Bill ${bill.status === "paid" ? "PAID" : "UNPAID"}: total ${pesoText(bill.total)}, due ${dayText(bill.dueDate)}${late}${items ? `, items: ${items}` : ""}${proof.length ? `, payment proof: ${proof.join("/")}` : ""}`;
}

export function billLines(bills, proofs, today) {
  if (!bills) return ["Bills: could not be loaded"];
  const list = newest(bills);
  const unpaid = list.filter((b) => b.status !== "paid");
  const overdue = unpaid.filter((b) => isOverdue(b, today));
  const lines = [`Bills: ${list.length} total, ${unpaid.length} unpaid, ${overdue.length} overdue`];
  if (!proofs) lines.push("Payment proofs: could not be loaded");
  if (unpaid.length) lines.push(`Total still unpaid: ${pesoText(unpaid.reduce((sum, b) => sum + (Number(b.total) || 0), 0))}`);
  return lines.concat(list.slice(0, 6).map((b) => billLine(b, proofs, today)));
}

export function paymentLines(payments) {
  if (!payments) return ["Payments received: could not be loaded"];
  if (!payments.length) return [];
  const latest = newest(payments, "paidAt").slice(0, 4);
  return ["Payments received (latest): " + latest.map((p) => `${pesoText(p.amount)} on ${stamp(p.paidAt || p.createdAt)}${p.method ? ` via ${safe(p.method, 20)}` : ""}`).join("; ")];
}

export function section(title, rows, limit, toLine) {
  if (!rows) return [`${title} could not be loaded`];
  if (!rows.length) return [];
  return [title, ...newest(rows).slice(0, limit).map(toLine)];
}

export function buildTenantText({ user, records, today }) {
  const [me, bills, payments, proofs, repairs, reservations, notices, rooms, announcements] = records;
  const name = tenantName(user, me);
  const lines = [
    `Today: ${dayText(today)}`,
    `Tenant name: ${name || "unknown"}`,
    roomLine(rooms, user.uid),
    ...reservationLines(reservations),
    ...billLines(bills, proofs, today),
    ...paymentLines(payments),
    ...section("Repair requests (latest):", repairs, 4, (r) => `- "${safe(r.title, 80)}" status ${safe(r.status, 20)}, sent ${stamp(r.createdAt)}`),
    ...section("Recent notifications:", notices, 4, (n) => `- ${stamp(n.createdAt)} ${safe(n.title, 60)}: ${safe(n.message, 220)}`),
    ...section("Latest announcements:", announcements, 3, (a) => `- ${safe(a.title, 60)}: ${safe(a.message, 220)}`),
  ];
  return { text: lines.join("\n"), name };
}