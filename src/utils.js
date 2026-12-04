// Passwords are handled by Firebase Authentication and access is enforced by
// database.rules.json: there is no password or permission logic in the browser.

export const todayStr = () => new Date().toISOString().slice(0, 10)

export const weekDays = () => {
  const t = new Date(), d = t.getDay(), m = new Date(t)
  m.setDate(t.getDate() - ((d + 6) % 7))
  return Array.from({ length: 7 }, (_, i) => {
    const x = new Date(m)
    x.setDate(m.getDate() + i)
    return x.toISOString().slice(0, 10)
  })
}

// Profile list without any legacy password fields.
export function safeStudents(students) {
  return (students || []).map(({ password, ...rest }) => rest)
}
