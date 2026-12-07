import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'

// An admin account (Yarin, Oran, and so on). Admins sign in with email and password.
// The ADMIN_PASSWORD from .env also still opens the admin panel, as the main ("owner") login.

const adminSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, required: true, trim: true, lowercase: true, unique: true, maxlength: 254 },
    passwordHash: { type: String, required: true, select: false },
    lastLoginAt: { type: Date, default: null },
    /** Who this account is in the team: the control center sends "move to Oran" to the account marked "oren". */
    team: { type: String, enum: ['', 'yarin', 'oren'], default: '' },
    /** A WhatsApp number for team alerts (optional; only admins with a number get them). */
    phone: { type: String, default: '', trim: true, maxlength: 30 },
  },
  { timestamps: true },
)

export type AdminDoc = HydratedDocument<InferSchemaType<typeof adminSchema>>

export const Admin = model('Admin', adminSchema)

export function toAdminAccountView(a: AdminDoc) {
  return {
    id: a.id as string,
    name: a.name,
    email: a.email,
    createdAt: a.createdAt,
    lastLoginAt: a.lastLoginAt,
    team: (a.team ?? '') as '' | 'yarin' | 'oren',
    phone: a.phone ?? '',
  }
}
