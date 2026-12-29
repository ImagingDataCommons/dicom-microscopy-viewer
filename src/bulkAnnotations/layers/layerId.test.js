import { createPathLayer } from './pathLayer.js'
import { createPointLayer } from './pointLayer.js'
import { createPolygonLayer } from './polygonLayer.js'

/**
 * deck.gl sets up a layer's extensions only when it creates the layer, so a
 * layer that gains a filter must not take the id of the unfiltered one.
 */
describe('layers filtered by a measurement', () => {
  const geometry = {
    id: 'group',
    positions: new Float32Array([0, 0, 1, 0, 1, 1, 0, 0]),
    startIndices: new Uint32Array([0, 4]),
    length: 1,
    color: [255, 0, 0, 255],
    fillColor: [255, 0, 0, 255],
  }

  it.each([
    ['path', createPathLayer],
    ['point', createPointLayer],
    ['polygon', createPolygonLayer],
  ])('gives a filtered %s layer an id of its own', (_name, create) => {
    const plain = create(geometry)
    const filtered = create({
      ...geometry,
      filterValues: new Float32Array(4),
      filterRange: [0, 1],
    })
    expect(plain.id).toBe('group')
    expect(plain.props.extensions).toHaveLength(0)
    expect(filtered.id).not.toBe(plain.id)
    expect(filtered.props.extensions).toHaveLength(1)
  })
})
