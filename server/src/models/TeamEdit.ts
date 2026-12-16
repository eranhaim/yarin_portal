import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'

// "Edit as the customer" (Yarin, 16 Dec): the team fills in answers, writes scripts and fixes fields in the customer's
// own screens. Each field the team changed keeps one mark here, and the screens show a badge next to it ("נערך ע״י
// ירין"). When the customer later changes that field themselves, the mark goes away: the text is theirs again.
// The team can also leave a note on a field (Yarin, 16 Dec): the badge opens a bubble with the note and the writer's
// photo. A note stays when the customer changes the field; only the team removes it.
//
// key: a stable name of one field on one screen, for example "ws:<taskId>:<fieldId>" (a worksheet answer),
// "diag:<field>" (the business diagnosis), "content:<id>:<field>" (a script), "crm:<id>:<field>" (a lead).

const teamEditSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    key: { type: String, required: true, maxlength: 200 },
    // An admin's id, or 'owner' for the main password (auth/session.ts).
    adminId: { type: String, default: null },
    /** The team member's name, as the badge shows it. */
    by: { type: String, default: '', maxlength: 80 },
    at: { type: Date, default: Date.now },
    /** false: only a note, the field itself is the customer's (no "נערך ע״י"). Old marks have no value: edited. */
    edited: { type: Boolean, default: true },
    note: { type: String, default: '', maxlength: 600 },
    noteAdminId: { type: String, default: null },
    noteBy: { type: String, default: '', maxlength: 80 },
    noteAt: { type: Date, default: null },
  },
  { versionKey: false },
)

teamEditSchema.index({ customerId: 1, key: 1 }, { unique: true })

export type TeamEditDoc = HydratedDocument<InferSchemaType<typeof teamEditSchema>>
export const TeamEdit = model('TeamEdit', teamEditSchema)
