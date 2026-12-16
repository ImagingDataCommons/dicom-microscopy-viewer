import Decoder from './decoderAbstract.js'

it('returns a copy of the frame, not a view of the codec memory', async () => {
  const wasmMemory = new Uint8Array(1024)
  const decoder = new Decoder()
  decoder.codec = {}
  decoder.decoder = {
    getEncodedBuffer: (length) => wasmMemory.subarray(0, length),
    decode: () => wasmMemory.fill(7, 512, 524),
    getDecodedBuffer: () => wasmMemory.subarray(512, 524),
    getFrameInfo: () => ({}),
  }

  const { frameBuffer } = await decoder.decode(new Uint8Array([1, 2]))

  expect(frameBuffer).toEqual(new Uint8Array(12).fill(7))
  expect(frameBuffer.buffer).not.toBe(wasmMemory.buffer)
  expect(frameBuffer.buffer.byteLength).toBe(12)
})
