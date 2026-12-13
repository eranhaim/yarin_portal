import { Schema } from 'mongoose'
import { FILE_KINDS } from '../whatsapp/filePayload.ts'

/** A file in the bucket that goes out with a WhatsApp message (never its address: that is signed at send time). */
export const storedFileSchema = new Schema(
  {
    key: { type: String, required: true, maxlength: 500 },
    /** The name the participant sees. */
    name: { type: String, default: '', maxlength: 200 },
    type: { type: String, default: '', maxlength: 120 },
    size: { type: Number, default: 0 },
    kind: { type: String, enum: FILE_KINDS, required: true },
  },
  { _id: false },
)
