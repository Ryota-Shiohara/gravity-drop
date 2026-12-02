import { INPUT_MAX } from './physics.js'

const radians = Math.PI / 180
const deadZone = Math.sin(3 * radians)
const fullTilt = Math.sin(24 * radians)

export function tiltInput(beta, gamma, screenAngle) {
  const forward = beta * radians
  const sideways = gamma * radians
  const angle = screenAngle * radians

  // Project gravity onto the plane of the phone, using screen-down as positive Y.
  const x = Math.cos(forward) * Math.sin(sideways)
  const y = Math.sin(forward)
  const slope = Math.hypot(x, y)
  if (slope <= deadZone) return [0, 0]

  const scale = INPUT_MAX * Math.min(1, (slope - deadZone) / (fullTilt - deadZone)) / slope
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  return [
    Math.round((x * cos + y * sin) * scale) || 0,
    Math.round((y * cos - x * sin) * scale) || 0,
  ]
}
