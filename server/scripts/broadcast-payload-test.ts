// The Green API calls for a message with a file (no network, no database, nothing is sent):
//   node --test scripts/broadcast-payload-test.ts
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CAPTION_MAX, deliveryCalls, fileKindOf, fileNameFor, type OutgoingFile } from '../src/whatsapp/filePayload.ts'

const chat = '972500000000@c.us'
const url = 'https://bucket.example/broadcasts/x?X-Amz-Signature=abc'
const file = (kind: OutgoingFile['kind'], name: string, type: string): OutgoingFile => ({ url, name, type, kind })

test('a text alone is one sendMessage, as before', () => {
  assert.deepEqual(deliveryCalls(chat, 'היי דנה', null), [{ method: 'sendMessage', body: { chatId: chat, message: 'היי דנה', linkPreview: false } }])
})

test('a video with a short text: one sendFileByUrl with the text as its caption', () => {
  const calls = deliveryCalls(chat, 'היי דנה, צפו בסרטון', file('video', 'שיעור 3.mp4', 'video/mp4'))
  assert.deepEqual(calls, [{ method: 'sendFileByUrl', body: { chatId: chat, urlFile: url, fileName: 'שיעור 3.mp4', caption: 'היי דנה, צפו בסרטון' } }])
})

test('a caption of exactly 1024 characters still fits', () => {
  const text = 'א'.repeat(CAPTION_MAX)
  const calls = deliveryCalls(chat, text, file('image', 'a.png', 'image/png'))
  assert.equal(calls.length, 1)
  assert.equal(calls[0]!.method === 'sendFileByUrl' && calls[0]!.body.caption, text)
})

test('a longer text: the file first without a caption, then the text', () => {
  const text = 'א'.repeat(CAPTION_MAX + 1)
  const calls = deliveryCalls(chat, text, file('file', 'מצגת.pdf', 'application/pdf'))
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[0], { method: 'sendFileByUrl', body: { chatId: chat, urlFile: url, fileName: 'מצגת.pdf' } })
  assert.deepEqual(calls[1], { method: 'sendMessage', body: { chatId: chat, message: text, linkPreview: false } })
})

test('audio never has a caption: the voice message, then the text', () => {
  const calls = deliveryCalls(chat, 'שמעו את זה', file('audio', 'הקלטה.ogg', 'audio/ogg'))
  assert.deepEqual(
    calls.map((c) => c.method),
    ['sendFileByUrl', 'sendMessage'],
  )
  assert.equal(calls[0]!.method === 'sendFileByUrl' && 'caption' in calls[0]!.body, false)
})

test('a file without text is one call without a caption; nothing at all is no call', () => {
  assert.deepEqual(deliveryCalls(chat, '  ', file('audio', 'voice.ogg', 'audio/ogg')), [
    { method: 'sendFileByUrl', body: { chatId: chat, urlFile: url, fileName: 'voice.ogg' } },
  ])
  assert.deepEqual(deliveryCalls(chat, '', null), [])
})

test('the file name always has the extension that matches its type (Green API picks the kind by it)', () => {
  assert.equal(fileNameFor('הקלטה', 'audio/ogg'), 'הקלטה.ogg')
  assert.equal(fileNameFor('voice.webm', 'audio/ogg'), 'voice.ogg')
  assert.equal(fileNameFor('IMG_1.JPEG', 'image/jpeg'), 'IMG_1.jpeg')
  assert.equal(fileNameFor('clip.mov', 'video/quicktime'), 'clip.mov')
  assert.equal(fileNameFor('a/b:c?.pdf', 'application/pdf'), 'a b c.pdf')
  assert.equal(fileNameFor('', 'video/mp4'), 'file.mp4')
})

test('only video, audio, images and PDF may be attached', () => {
  assert.equal(fileKindOf('video/mp4'), 'video')
  assert.equal(fileKindOf('audio/webm;codecs=opus'), 'audio')
  assert.equal(fileKindOf('image/heic'), 'image')
  assert.equal(fileKindOf('application/pdf'), 'file')
  assert.equal(fileKindOf('application/zip'), null)
  assert.equal(fileKindOf('text/html'), null)
  assert.equal(fileKindOf('video'), null)
})
