// The example of the first package format, exactly as Show Tracker 2.2.3 gave it out: packages like it must keep opening with the same meaning.
export const PACKAGE_V1 = {
  schema_version: 1,
  source: 'Example package (synthetic data)',
  venues: [
    { ref: 'harbor-hall', name: 'Harbor Hall', city: 'Boston', address: null },
    { ref: 'riverside-park', name: 'Riverside Park', city: 'Cambridge', address: '1 River Road' },
  ],
  artists: [
    { ref: 'example-headliner', name: 'The Example Headliners', spotify_id: null },
    { ref: 'sample-support', name: 'Sample Support', spotify_id: null },
    { ref: 'local-opener', name: 'Local Opener', spotify_id: null },
  ],
  groups: [
    { ref: 'riverside-fest', name: 'Riverside Fest 2027', type: 'festival', description: null },
  ],
  shows: [
    {
      import_id: 'show-001', title: 'The Example Headliners: Spring Tour', date: '2027-04-10', time: '19:30',
      venue: 'harbor-hall', group: null,
      lineup: [
        { artist: 'example-headliner', billing: 'headliner' },
        { artist: 'sample-support', billing: 'support' },
      ],
      ticket_url: 'https://www.ticketmaster.com/event/example', ticket_provider: 'ticketmaster', notes: 'All ages · Doors at 6:30 PM',
      poster: 'posters/show-001.png',
    },
    {
      import_id: 'fest-day-1', title: 'Riverside Fest 2027: Day 1', date: '2027-06-12', time: '12:00',
      venue: 'riverside-park', group: 'riverside-fest',
      lineup: [{ artist: 'example-headliner', billing: 'headliner' }, { artist: 'local-opener', billing: 'local' }],
      poster: 'posters/riverside-fest.png',
    },
    {
      import_id: 'fest-day-2', title: 'Riverside Fest 2027: Day 2', date: '2027-06-13', time: '12:00',
      venue: 'riverside-park', group: 'riverside-fest',
      lineup: [{ artist: 'sample-support', billing: 'headliner' }],
      poster: 'posters/riverside-fest.png',
    },
    {
      import_id: 'show-004', title: 'Local Opener', date: '2027-05-02', time: null,
      venue: 'harbor-hall', lineup: [{ artist: 'local-opener', billing: 'headliner' }],
      review_flags: ['The flyer gives no start time.'],
    },
  ],
}
