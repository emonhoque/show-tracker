// Coordinates and guide lines as somebody types them, and the check for points that are probably wrong (FT-0296, FT-0239).
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { coordinateDoubt, coordinateWarning, isFromOpenStreetMap, pointOf, pointText, readCoordinates, readGuidePlace, readGuidePlaces } = await import('../../lib/venue-guide.ts')
const { missingDetails, missingPage, namedIn } = await import('../../lib/venue-details.ts')
const value = (text) => { const read = readCoordinates(text); return read.ok ? read.value : read.error }

test('a point is read from numbers, degrees, geo: and OpenStreetMap links, and always written one way', () => {
  for (const text of ['42.3467,-71.0972', ' 42.3467  -71.0972 ', '42.34670, -71.09720', 'geo:42.3467,-71.0972?z=18', '42.3467° N, 71.0972° W', 'https://www.openstreetmap.org/?mlat=42.3467&mlon=-71.0972#map=18/42.3/-71.0', 'https://www.openstreetmap.org/#map=18/42.3467/-71.0972']) {
    assert.equal(value(text), '42.3467, -71.0972', text)
  }
  assert.equal(value('-33.85678, 151.21530'), '-33.85678, 151.2153')
  assert.equal(value('35.6581234567, 139.7017'), '35.658123, 139.7017')
  assert.equal(pointText(pointOf({ latitude: '42.500000', longitude: -71.0972 })), '42.5, -71.0972', 'the database may answer with text')
  assert.equal(pointOf({ latitude: null, longitude: null }), null)
})

test('a point with few decimals is kept as written, with a warning; reading a stored point again never refuses it', () => {
  for (const text of ['42.3500, -71.0410', '42.35, -71.041', '42.35, -71.04', '42, -71']) {
    const read = readCoordinates(text)
    assert.equal(read.ok, true, text)
    assert.equal(value(read.value), read.value, 'the short form is the same point')
  }
  assert.equal(value('42.3500, -71.0410'), '42.35, -71.041', 'no digit is added')
  assert.equal(coordinateWarning('42.3500, -71.0410'), null)
  assert.match(coordinateWarning('42.35, -71.041'), /3 decimals, .* 100 meters unless zeros/)
  assert.match(coordinateWarning('42.35, -71.04'), /a kilometer/)
  assert.equal(coordinateWarning('Kenmore Square'), null, 'not a point: that is an error, not a warning')
})

test('an impossible or unreadable point is refused with a reason', () => {
  assert.match(value('142.3467, -71.0972'), /Latitude comes first/)
  assert.match(value('Kenmore Square'), /for example/)
  assert.match(value('https://www.openstreetmap.org/way/123'), /no point/)
  assert.match(value('https://maps.example.test/@42.3467,-71.0972,17z'), /for example/, 'other maps’ data is not ours to copy')
})

test('a station or a car park is a name, a detail and minutes on foot', () => {
  assert.deepEqual(readGuidePlace('Kenmore; Green Line B, C, D; 4 min'), { name: 'Kenmore', detail: 'Green Line B, C, D', minutes: 4 })
  assert.deepEqual(readGuidePlace('Shibuya'), { name: 'Shibuya', detail: null, minutes: null })
  assert.deepEqual(readGuidePlace('Platform 9; 7'), { name: 'Platform 9', detail: null, minutes: 7 })
  assert.deepEqual(readGuidePlaces('Kenmore;  Green Line ;4\n\nFenway;;9').value, ['Kenmore; Green Line; 4', 'Fenway; 9'])
  assert.deepEqual(readGuidePlaces('A | B').value, ['A', 'B'])
  assert.match(readGuidePlaces(Array.from({ length: 9 }, (_, n) => `S${n}`).join('|')).error, /at most 8/)
  assert.match(readGuidePlaces('Airport; 300').error, /too far/)
})

test('a point outside its time zone or far from the city’s other venues is doubted, and listed', () => {
  const boston = (id, latitude, longitude, extra = {}) => ({ id, city: 'Boston, MA', country: 'US', time_zone: 'America/New_York', latitude, longitude, ...extra })
  const others = [boston('a', 42.3467, -71.0972), boston('b', 42.3521, -71.0552)]
  const doubt = (venue) => coordinateDoubt(venue, others, new Date('2026-12-01T12:00:00Z'))
  assert.equal(doubt(others[0]), null)
  assert.match(doubt(boston('c', 42.3467, 71.0972)), /time zone/, 'the minus sign was forgotten')
  assert.match(doubt(boston('d', 40.7505, -73.9934)), /far from the other venues in Boston/)
  assert.equal(doubt(boston('e', 40.7505, -73.9934, { city: 'New York, NY' })), null)
  assert.equal(doubt(boston('f', null, null)), null)
  const record = (extra) => ({ id: 'x', name: 'Hall', address: '1 A St', image_url: 'x', region: 'MA', country: 'US', time_zone: 'America/New_York', latitude: 42.3, coordinate_doubt: null, ...extra })
  assert.deepEqual([missingDetails(record()), missingDetails(record({ latitude: null })), missingDetails(record({ coordinate_doubt: 'far' })), missingDetails(record({ latitude: undefined }))], [[], ['coordinates'], ['coordinates'], []])
  const page = missingPage([record({ latitude: null }), record({ id: 'y', address: null })], 'any', 0, 25)
  assert.deepEqual([page.counts.any, page.counts.coordinates], [1, 1], 'coordinates are optional')
  assert.deepEqual([namedIn('any', 'coordinates', record()), namedIn('coordinates', 'coordinates', record()), namedIn('any', 'coordinates', record({ coordinate_doubt: 'far' }))], [false, true, true])
})

test('OpenStreetMap is recognized as a source, for the credit its licence asks', () => {
  assert.equal(isFromOpenStreetMap('OpenStreetMap, node 1'), true)
  assert.equal(isFromOpenStreetMap('Venue website'), false)
})
