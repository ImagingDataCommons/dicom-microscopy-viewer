const { PaletteColorLookupTable } = require('./color')

describe('color.PaletteColorLookupTable', () => {
  it('interprets non-segmented 8-bit LUT data (descriptor [n, first, 8])', () => {
    // 256 entries of 8-bit values forming a ramp 0..255.
    const descriptor = [256, 0, 8]
    const ramp = new Uint8Array(256)
    for (let i = 0; i < 256; i++) {
      ramp[i] = i
    }
    const lut = new PaletteColorLookupTable({
      uid: '1.2.3',
      redDescriptor: descriptor,
      greenDescriptor: descriptor,
      blueDescriptor: descriptor,
      redData: ramp,
      greenData: ramp.slice(),
      blueData: ramp.slice()
    })
    expect(lut.data.length).toBe(256)
    expect(lut.data[0]).toEqual([0, 0, 0])
    expect(lut.data[255]).toEqual([255, 255, 255])
  })

  it('interprets 8-bit LUT data byte-packed in an OW ArrayBuffer', () => {
    // Conformant Presentation States encode 8-bit entries inside an OW element,
    // which arrives as a raw ArrayBuffer (e.g. via dcmjs readFile). A 256-entry
    // 8-bit LUT therefore occupies 256 bytes and must NOT be read as 128 16-bit
    // words.
    const descriptor = [256, 0, 8]
    const bytes = new Uint8Array(256)
    for (let i = 0; i < 256; i++) {
      bytes[i] = i
    }
    const buffer = bytes.buffer
    const lut = new PaletteColorLookupTable({
      uid: '1.2.3',
      redDescriptor: descriptor,
      greenDescriptor: descriptor,
      blueDescriptor: descriptor,
      redData: buffer,
      greenData: bytes.slice().buffer,
      blueData: bytes.slice().buffer
    })
    expect(lut.data.length).toBe(256)
    expect(lut.data[0]).toEqual([0, 0, 0])
    expect(lut.data[255]).toEqual([255, 255, 255])
  })

  it('reinterprets a Uint16Array that actually holds byte-packed 8-bit entries', () => {
    // Reproduces the failure mode where a 256-byte OW LUT was eagerly wrapped
    // in a Uint16Array (yielding 128 elements) before reaching the LUT.
    const descriptor = [256, 0, 8]
    const bytes = new Uint8Array(256)
    for (let i = 0; i < 256; i++) {
      bytes[i] = i
    }
    const packed = new Uint16Array(bytes.buffer) // length 128
    expect(packed.length).toBe(128)
    const lut = new PaletteColorLookupTable({
      uid: '1.2.3',
      redDescriptor: descriptor,
      greenDescriptor: descriptor,
      blueDescriptor: descriptor,
      redData: packed,
      greenData: new Uint16Array(bytes.slice().buffer),
      blueData: new Uint16Array(bytes.slice().buffer)
    })
    expect(lut.data.length).toBe(256)
    expect(lut.data[255]).toEqual([255, 255, 255])
  })

  it('interprets non-segmented 16-bit LUT data from an ArrayBuffer', () => {
    const descriptor = [256, 0, 16]
    const values = new Uint16Array(256)
    for (let i = 0; i < 256; i++) {
      values[i] = Math.round((i / 255) * 65535)
    }
    const lut = new PaletteColorLookupTable({
      uid: '1.2.3',
      redDescriptor: descriptor,
      greenDescriptor: descriptor,
      blueDescriptor: descriptor,
      redData: values.buffer,
      greenData: values.slice().buffer,
      blueData: values.slice().buffer
    })
    expect(lut.data.length).toBe(256)
    // 16-bit values are rescaled to 8-bit output.
    expect(lut.data[255]).toEqual([255, 255, 255])
  })

  it('throws when the data length does not match the descriptor', () => {
    const descriptor = [256, 0, 8]
    expect(() => {
      // eslint-disable-next-line no-new
      new PaletteColorLookupTable({
        uid: '1.2.3',
        redDescriptor: descriptor,
        greenDescriptor: descriptor,
        blueDescriptor: descriptor,
        redData: new Uint8Array(10),
        greenData: new Uint8Array(10),
        blueData: new Uint8Array(10)
      })
    }).toThrow(/wrong number of entries/)
  })

  describe('segmented LUT data', () => {
    const expand = (numberOfEntries, words) => {
      const descriptor = [numberOfEntries, 0, 16]
      const lut = new PaletteColorLookupTable({
        uid: '1.2.3',
        redDescriptor: descriptor,
        greenDescriptor: descriptor,
        blueDescriptor: descriptor,
        redSegmentedData: new Uint16Array(words),
        greenSegmentedData: new Uint16Array(words),
        blueSegmentedData: new Uint16Array(words),
        applyDisplayGammaCorrection: false
      })
      return lut.data.map((rgb) => rgb[0])
    }

    it('reads one value for each entry of a discrete segment', () => {
      expect(expand(4, [0, 4, 10, 20, 30, 40])).toEqual([10, 20, 30, 40])
    })

    it('reads the segment that follows a discrete segment', () => {
      expect(expand(5, [0, 3, 10, 20, 30, 0, 2, 40, 50])).toEqual([
        10, 20, 30, 40, 50
      ])
    })

    it('connects a linear segment to the end of the previous segment', () => {
      /** The line starts at the previous entry, which is not repeated */
      expect(expand(4, [0, 1, 0, 1, 3, 90])).toEqual([0, 30, 60, 90])
      expect(expand(4, [0, 1, 90, 1, 3, 0])).toEqual([90, 60, 30, 0])
    })

    it('ends a linear segment with one entry at its endpoint', () => {
      expect(expand(2, [0, 1, 10, 1, 1, 90])).toEqual([10, 90])
    })

    it('expands a full range 16-bit ramp to an even 8-bit ramp', () => {
      const ramp = Array.from({ length: 256 }, (_, i) => i)
      expect(expand(256, [0, 1, 0, 1, 255, 65535])).toEqual(ramp)
    })

    it('copies the segments that an indirect segment points to', () => {
      /**
       * Copies two segments, a discrete and a linear one, that start at word
       * 3, which is byte 6
       */
      const words = [0, 1, 5, 0, 2, 10, 20, 1, 2, 40, 2, 2, 6, 0]
      expect(expand(9, words)).toEqual([5, 10, 20, 30, 40, 10, 20, 30, 40])
    })

    it('connects a copied linear segment to the entry before the copy', () => {
      const words = [0, 1, 0, 1, 2, 100, 0, 1, 0, 2, 1, 6, 0]
      expect(expand(6, words)).toEqual([0, 50, 100, 0, 50, 100])
    })

    it('ignores a padding word after the last segment', () => {
      expect(expand(2, [0, 2, 10, 20, 0])).toEqual([10, 20])
    })

    it('stops when the table is full', () => {
      expect(expand(3, [0, 1, 0, 1, 4, 40, 0, 1, 7])).toEqual([0, 10, 20])
      /** Few words that ask for billions of entries */
      const count = 300
      const segments = new Array(count).fill([1, 65535, 9]).flat()
      const copies = new Array(count).fill([2, count, 0, 0]).flat()
      const startTime = Date.now()
      expect(expand(2, [...segments, ...copies])).toHaveLength(2)
      expect(Date.now() - startTime).toBeLessThan(2000)
    })

    it('throws on an unknown segment type', () => {
      expect(() => expand(2, [3, 2, 10])).toThrow(/segment type "3"/)
    })

    it('throws when an indirect segment points to another one', () => {
      expect(() => expand(2, [0, 1, 10, 2, 1, 6, 0])).toThrow(
        /segment type "2"/
      )
    })
  })
})
