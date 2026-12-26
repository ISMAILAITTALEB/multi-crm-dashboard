export const DEAL_STAGES = ['lead', 'qualified', 'proposal', 'negotiation', 'won', 'lost'];
export const CONTACT_STATUSES = ['lead', 'active', 'customer', 'churned'];
export const TASK_STATUSES = ['todo', 'in_progress', 'done'];
export const TASK_PRIORITIES = ['low', 'medium', 'high'];
export const ACTIVITY_TYPES = ['note', 'call', 'email', 'meeting', 'demo'];
export const ROLES = ['owner', 'admin', 'member'];

export class ApiError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function isEmail(value) {
  return typeof value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

export function slugify(name) {
  const base = String(name || 'workspace')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return base || 'workspace';
}

// Pick only allow-listed fields from a request body, trimming strings and
// turning empty strings into null so optional FKs/dates clear cleanly.
export function pickFields(body, allowed) {
  const out = {};
  for (const field of allowed) {
    if (body && Object.prototype.hasOwnProperty.call(body, field)) {
      let value = body[field];
      if (typeof value === 'string') {
        value = value.trim();
        if (value === '') value = null;
      }
      out[field] = value;
    }
  }
  return out;
}

export function validateEnum(fields, field, allowed) {
  if (fields[field] != null && !allowed.includes(fields[field])) {
    throw new ApiError(400, `${field} must be one of: ${allowed.join(', ')}`, 'VALIDATION');
  }
}

export function requireFields(fields, required, { partial = false } = {}) {
  for (const field of required) {
    const missing = partial
      ? field in fields && (fields[field] == null || fields[field] === '')
      : fields[field] == null || fields[field] === '';
    if (missing) throw new ApiError(400, `${field} is required`, 'VALIDATION');
  }
}

export function validateNumber(fields, field) {
  if (fields[field] != null) {
    const n = Number(fields[field]);
    if (!Number.isFinite(n) || n < 0) {
      throw new ApiError(400, `${field} must be a non-negative number`, 'VALIDATION');
    }
    fields[field] = n;
  }
}

export function validateDate(fields, field) {
  if (fields[field] != null && !/^\d{4}-\d{2}-\d{2}$/.test(String(fields[field]))) {
    throw new ApiError(400, `${field} must be a date (YYYY-MM-DD)`, 'VALIDATION');
  }
}
