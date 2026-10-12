# Timezones and daylight saving

[Documentation index](README.md)

## Set the display timezone

Open Display settings and use the searchable Display timezone field. Enter/select
an IANA name such as `America/New_York` or `Asia/Kathmandu`, then press Enter or leave
the field. The browser-timezone icon adopts the browser's currently detected zone.
The reset icon restores UTC. UTC is the default when no preference exists or a saved
preference is invalid. The choice is stored in this browser's local storage under
`orbital-timezone`; there is no server account setting or automatic observer-location
timezone lookup.

The setting changes header/timeline clocks, exact-reading labels, element epochs,
forecast intervals, sky-chart times, and data acquisition/save/refresh timestamps.
Labels show UTC or the applicable UTC offset, calculated at the displayed timestamp.
Cross-midnight forecasts show both local dates; intervals crossing an offset change
show both offsets. Date-only classification assertions stay date-only and are not
shifted to an invented midnight instant.

## What does not change

Changing timezone does not seek, change playback mode, move the observer, recompute
a pass, or modify orbital coordinates. The shared simulation clock remains epoch
milliseconds. Requests, response timestamps, revisions, exact-sample matching, JSON
exports, and calendar event timestamps remain UTC. Calendar applications can display
those UTC events in each recipient's own timezone.

## Enter a local simulation time

Both date/time controls interpret entries in the selected zone and convert them to
one UTC instant before seeking. They buffer edits while focused so live-clock updates
do not overwrite typing.

At a spring-forward gap, some wall-clock times do not exist. Those entries open a
Time unavailable dialog and do not seek; choose another time. Playback continues
normally unless you paused it.

At a fall-back transition, some times occur twice. The Repeated local time dialog
requires an explicit Earlier or Later occurrence, each labeled with its UTC offset.
Apply time remains disabled until a choice is made. Cancel/Escape makes no seek.
For example, New York's `2026-11-01 01:30` has instants `05:30Z` and `06:30Z`.

## Local-day timeline

The scrubber spans the selected zone's civil day, from its first valid instant to
the next day's first valid instant. Day lengths are not assumed to be 86400 seconds:
23-, 25-, and fractional-hour transition days are supported. Skipped midnights begin
at the first valid local time. Slider values are elapsed seconds, so both occurrences
of a repeated hour remain reachable. Offset labels distinguish them.

Five ticks divide the actual elapsed day into quarters. On a transition day their
local-time labels can differ from the usual 06:00/12:00/18:00. Hover/accessibility
labels include the date and offset. A final midnight is shown as 24:00 for clarity.

## Implementation and verification

[timezone.ts](../frontend/src/timezone.ts) uses the
[Temporal polyfill](https://github.com/js-temporal/temporal-polyfill) for conversion,
gap/fold resolution, and local-day boundaries, and `Intl.DateTimeFormat` for display.
[TimezoneContext.tsx](../frontend/src/TimezoneContext.tsx) owns browser-local preferences.
The library uses the runtime's timezone data; update your browser when timezone rules
change. No hand-coded daylight-saving tables or external timezone API is required.

```sh
npm run test:timezone
```

Tests cover UTC fallback, saved preferences, midnight, half/quarter-hour offsets,
invalid dates, spring gaps, repeated hours, 23/25/23.5-hour days, skipped midnight,
forecast/source rendering, and unchanged UTC calendar output. Browser QA additionally
checks that changing timezone does not seek, a gap is rejected, a repeated time needs
a choice, the slider reflects a 25-hour day, and the setting survives reload.
