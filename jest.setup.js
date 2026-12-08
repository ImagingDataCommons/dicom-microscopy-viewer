// jsdom has no TextEncoder/TextDecoder; dcmjs 1.x uses them when it loads.
const { TextEncoder, TextDecoder } = require('node:util')

globalThis.TextEncoder ??= TextEncoder
globalThis.TextDecoder ??= TextDecoder
