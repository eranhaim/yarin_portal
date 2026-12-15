import { model, Schema } from 'mongoose'

// The templates of the P1 tasks (Yarin, 15 Dec, answer 11): the lines of daily sales work that the system opens for a
// customer by their sales readiness. Yarin and Oran edit the wording, the time, the order and which ones are on, in
// the admin area; what each one measures is fixed in the code (tasks/templates.ts). One document for the whole
// portal; without it the defaults in the code are used.

export const templateSchema = new Schema(
  {
    key: { type: String, required: true, maxlength: 40 },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    result: { type: String, trim: true, default: '', maxlength: 300 },
    minutes: { type: Number, min: 5, max: 240, default: 20 },
    level: { type: Number, enum: [1, 2, 3, 4], default: 1 },
    active: { type: Boolean, default: true },
    order: { type: Number, default: 0 },
  },
  { _id: false },
)

const taskTemplatesSchema = new Schema(
  {
    key: { type: String, default: 'main', unique: true },
    templates: { type: [templateSchema], default: [] },
    by: { type: String, default: '', maxlength: 120 },
  },
  { timestamps: true },
)

export const TaskTemplates = model('TaskTemplates', taskTemplatesSchema)
