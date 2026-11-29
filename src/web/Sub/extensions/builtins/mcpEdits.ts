import type { TimelineActions } from '../../hooks/useTimeline'
import {
  DEFAULT_SONG_METADATA,
  MAX_GATE_TICKS,
  MAX_LOOP_COUNT,
  MAX_MARKER_PITCH,
  MAX_SOUND_STOP_TRACK,
  MAX_TIMELINE_MARKERS,
  MIN_MARKER_PITCH,
  SINGLE_SHOT_CURVE_PREVIEW_TICKS,
  TRACK_COLORS,
  isSoundStopMarker,
  type Curve,
  type Marker,
  type MasterBus,
  type TempoMapEvent,
  type TimelineSettings,
  type TimelineState,
} from '../../types/timeline'
import { normalizeTempoMap, validateTempoMap } from '../../utils/tempoMap'
import { validateCurve } from '../../utils/timelineIO'
import type {
  CurveKeyframeInput, MarkerPatch, NoteFields, NoteInput, ProjectEdit, ReferencePatch,
  SettingsPatch, SoundStopInput, Supplied, TempoInput, TrackEdit, TrackPatch,
} from './mcpToolTypes'

const MAX_TICK = 10_000_000
const MAX_EDITS = 128

function supplied<T extends object>(input: Supplied<T> | null | undefined): Partial<T> {
  return Object.fromEntries(Object.entries(input ?? {}).filter(([, value]) => value != null)) as Partial<T>
}

function requireRange(value: number, min: number, max: number, field: string, integer = false) {
  if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new Error(`${field} must be ${integer ? 'an integer' : 'a number'} between ${min} and ${max}.`)
  }
  return value
}

function requireBatch(size: number, label: string) {
  if (size < 1 || size > MAX_EDITS) throw new Error(`Provide between 1 and ${MAX_EDITS} ${label} per call.`)
}

function requirePatch(patch: object) {
  if (Object.keys(patch).length === 0) throw new Error('Provide at least one property to change.')
}

function trackFor(state: TimelineState, trackId: string) {
  const track = state.tracks.find(track => track.id === trackId)
  if (!track) throw new Error('The requested track does not exist in the active song.')
  return track
}

function unlockedTrack(state: TimelineState, trackId: string) {
  const track = trackFor(state, trackId)
  if (track.locked) throw new Error('Choose an unlocked track in the active song.')
  return track
}

function requireMarkerCapacity(state: TimelineState, count: number) {
  if (state.markers.length + count > MAX_TIMELINE_MARKERS) {
    throw new Error(`The song would exceed the ${MAX_TIMELINE_MARKERS} marker limit.`)
  }
}

function selectedMarkers(state: TimelineState, ids: string[]) {
  requireBatch(ids.length, 'marker IDs')
  const selected = new Set(ids)
  if (selected.size !== ids.length) throw new Error('Each marker ID must appear once per call.')
  const markers = state.markers.filter(marker => selected.has(marker.id))
  if (markers.length !== ids.length) throw new Error('A requested marker does not exist in the active song.')
  const lockedTracks = new Set(state.tracks.filter(track => track.locked).map(track => track.id))
  if (markers.some(marker => lockedTracks.has(marker.trackId))) throw new Error('Choose markers on unlocked tracks.')
  return new Map(markers.map(marker => [marker.id, marker]))
}

function curveForNote(input: CurveKeyframeInput[], duration: number, pitch: boolean): Curve | undefined {
  if (input.length === 0) return undefined
  if (input.length > MAX_EDITS) throw new Error(`A curve can contain at most ${MAX_EDITS} keyframes per edit.`)
  const curve: Curve = {
    keyframes: input.map(({ tick, value, interpolation, handleL, handleR }) => ({
      tick, value, interpolation, handleL: handleL ?? undefined, handleR: handleR ?? undefined,
    })),
  }
  const error = validateCurve(curve, duration, pitch ? MIN_MARKER_PITCH : 0, pitch ? MAX_MARKER_PITCH : 1, pitch)
  if (error) throw new Error(`${pitch ? 'Pitch curve' : 'Volume curve'} is invalid. ${error}`)
  return curve
}

const NOTE_RANGES = [
  ['variantIndex', -1, 10_000, true],
  ['volume', 0, 1, false],
  ['pitch', MIN_MARKER_PITCH, MAX_MARKER_PITCH, false],
  ['pan', -1, 1, false],
  ['laneY', 0, 1, false],
  ['retriggerInterval', 1, MAX_TICK, true],
] as const

function notePatch(input: NoteFields, current?: Marker): Partial<Marker> {
  const patch: Partial<Marker> = {}
  if (input.soundId != null) {
    if (input.soundId.length > 256 || !/^(?:[a-z0-9_.-]+:)?[a-z0-9_./-]+$/u.test(input.soundId)) {
      throw new Error('Provide a valid Minecraft sound event ID.')
    }
    patch.soundId = input.soundId
    if (input.soundId !== current?.soundId) patch.variantIndex = -1
  }
  for (const [field, min, max, integer] of NOTE_RANGES) {
    const value = input[field]
    if (value != null) patch[field] = requireRange(value, min, max, field, integer)
  }
  if (input.duration != null) patch.duration = requireRange(input.duration, 0, MAX_TICK, 'duration', true) || undefined
  if (input.gateTicks != null) patch.gateTicks = requireRange(input.gateTicks, 0, MAX_GATE_TICKS, 'gateTicks', true) || undefined
  const duration = (input.duration ?? current?.duration ?? 0) || SINGLE_SHOT_CURVE_PREVIEW_TICKS
  if (input.volumeCurve != null) patch.volumeCurve = curveForNote(input.volumeCurve, duration, false)
  if (input.pitchCurve != null) patch.pitchCurve = curveForNote(input.pitchCurve, duration, true)
  return patch
}

export function addNotes(actions: TimelineActions, state: TimelineState, trackId: string, notes: NoteInput[]) {
  unlockedTrack(state, trackId)
  requireBatch(notes.length, 'notes')
  requireMarkerCapacity(state, notes.length)
  const markerIds = actions.addMarkers(notes.map(note => ({
    soundId: 'block.note_block.harp',
    ...notePatch(note),
    trackId,
    tick: requireRange(note.tick, 0, MAX_TICK, 'tick', true),
  })))
  return { markerIds }
}

export function addSoundStops(actions: TimelineActions, state: TimelineState, trackId: string, stops: SoundStopInput[]) {
  unlockedTrack(state, trackId)
  requireBatch(stops.length, 'sound stoppers')
  requireMarkerCapacity(state, stops.length)
  const markerIds = actions.addMarkers(stops.map(({ tick, laneY, startTrack, endTrack }) => {
    if ((startTrack == null) !== (endTrack == null)) throw new Error('Provide both endpoints of the track range.')
    if (startTrack != null) requireRange(startTrack, 1, MAX_SOUND_STOP_TRACK, 'startTrack', true)
    if (endTrack != null) requireRange(endTrack, startTrack ?? 1, MAX_SOUND_STOP_TRACK, 'endTrack', true)
    return {
      trackId,
      tick: requireRange(tick, 0, MAX_TICK, 'tick', true),
      laneY: laneY == null ? undefined : requireRange(laneY, 0, 1, 'laneY'),
      action: startTrack == null || endTrack == null
        ? { type: 'sound-stop', scope: 'all' }
        : { type: 'sound-stop', scope: 'track-range', startTrack, endTrack },
    }
  }))
  return { markerIds }
}

export function updateMarkers(
  actions: TimelineActions,
  state: TimelineState,
  updates: { id: string, patch: MarkerPatch }[],
) {
  const markers = selectedMarkers(state, updates.map(update => update.id))
  const patches = new Map(updates.map(({ id, patch: input }) => {
    const current = markers.get(id)!
    const { tick, trackId, ...fields } = input
    if (isSoundStopMarker(current) && Object.entries(fields).some(([field, value]) => field !== 'laneY' && value != null)) {
      throw new Error('Sound stoppers support tick, trackId and laneY edits.')
    }
    const patch = notePatch(fields, current)
    if (trackId != null) patch.trackId = unlockedTrack(state, trackId).id
    if (tick != null) patch.tick = requireRange(tick, 0, MAX_TICK, 'tick', true)
    requirePatch(patch)
    return [id, patch] as const
  }))
  actions.updateMarkerBatch(patches)
  return { markerIds: [...patches.keys()] }
}

export function deleteMarkers(actions: TimelineActions, state: TimelineState, markerIds: string[]) {
  selectedMarkers(state, markerIds)
  actions.removeMarkers(markerIds)
  return { markerIds }
}

function trackProperties(properties: TrackPatch | null | undefined) {
  const patch = supplied(properties)
  if (patch.name !== undefined && (!patch.name.trim() || patch.name.length > 256)) {
    throw new Error('A track name must contain 1 to 256 characters.')
  }
  if (patch.color !== undefined && !TRACK_COLORS.includes(patch.color)) throw new Error('Unknown track color.')
  if (patch.gainDb !== undefined) requireRange(patch.gainDb, -60, 12, 'gainDb')
  if (patch.pan !== undefined) requireRange(patch.pan, -1, 1, 'pan')
  return patch
}

export function editTrack(actions: TimelineActions, state: TimelineState, edit: TrackEdit) {
  if (edit.op === 'add' || edit.op === 'duplicate') {
    if (state.tracks.length >= 1_024) throw new Error('The song has reached the 1,024 track limit for MCP edits.')
    if (edit.op === 'duplicate') {
      trackFor(state, edit.trackId)
      const count = state.markers.reduce((count, marker) => count + Number(marker.trackId === edit.trackId), 0)
      requireMarkerCapacity(state, count)
      return { trackId: actions.duplicateTrack(edit.trackId) }
    }
    const patch = trackProperties(edit.properties)
    if (edit.afterId != null) trackFor(state, edit.afterId)
    const trackId = actions.addTrack(edit.afterId ?? undefined)
    if (Object.keys(patch).length > 0) actions.updateTrack(trackId, patch)
    return { trackId }
  }

  const { trackId } = edit
  const track = trackFor(state, trackId)
  if (edit.op === 'update') {
    const patch = trackProperties(edit.properties)
    requirePatch(patch)
    actions.updateTrack(trackId, patch)
  }
  else if (edit.op === 'move') {
    actions.reorderTrack(trackId, requireRange(edit.toIndex, 0, state.tracks.length - 1, 'toIndex', true))
  }
  else {
    if (track.locked) throw new Error('Unlock the track before removing it.')
    if (state.tracks.length === 1) throw new Error('Keep at least one note track in the song.')
    actions.removeTrack(trackId)
  }
  return { trackId }
}

export function updateReferenceTrack(actions: TimelineActions, state: TimelineState, trackId: string, input: ReferencePatch) {
  const track = state.referenceAudio?.find(track => track.id === trackId)
  if (!track) throw new Error('The requested reference audio track does not exist.')
  const { offsetTicks, ...properties } = input
  const patch = {
    ...trackProperties(properties),
    ...(offsetTicks == null ? {} : { offsetTicks: requireRange(offsetTicks, 0, MAX_TICK, 'offsetTicks', true) }),
  }
  if (patch.offsetTicks !== undefined && track.locked) throw new Error('Unlock the reference track before moving it.')
  requirePatch(patch)
  actions.updateReferenceAudio(trackId, patch)
  return { trackId }
}

function updatedSettings(state: TimelineState, input: SettingsPatch): Partial<TimelineSettings> {
  const { loop, snap, ...properties } = input
  const patch: Partial<TimelineSettings> = supplied(properties)
  const error = validateTempoMap([], { ...state.settings, ...patch })
  if (error) throw new Error(error)
  if (patch.metronomeVolume !== undefined) requireRange(patch.metronomeVolume, 0, 1, 'metronomeVolume')
  if (snap != null) {
    const next = { ...state.settings.snap, ...supplied(snap) }
    if (![1, 2, 5, 10, 20].includes(next.tickStep) || ![1, 2, 4, 8, 16].includes(next.beatDivision)) {
      throw new Error('Use a tick step of 1, 2, 5, 10 or 20 and a beat division of 1, 2, 4, 8 or 16.')
    }
    patch.snap = next as TimelineSettings['snap']
  }
  if (loop != null) {
    const next = { ...state.settings.loop, ...supplied(loop) }
    requireRange(next.startTick, 0, state.lengthTicks - 1, 'loop.startTick', true)
    requireRange(next.endTick, next.startTick + 1, state.lengthTicks, 'loop.endTick', true)
    if (next.maxLoopCount !== undefined) requireRange(next.maxLoopCount, 0, MAX_LOOP_COUNT, 'loop.maxLoopCount', true)
    patch.loop = next
  }
  return patch
}

export function updateProject(actions: TimelineActions, getState: () => TimelineState, input: ProjectEdit) {
  const { lengthTicks, settings, master, credits } = input
  if ([lengthTicks, settings, master, credits].every(value => value == null)) {
    throw new Error('Provide at least one project property to change.')
  }
  if (lengthTicks != null) actions.setLength(requireRange(lengthTicks, 1, MAX_TICK, 'lengthTicks', true))
  if (settings != null) actions.setSettings(updatedSettings(getState(), settings))
  if (master != null) {
    const patch = supplied<MasterBus>(master)
    if (patch.gainDb !== undefined) requireRange(patch.gainDb, -60, 12, 'master.gainDb')
    if (patch.limiterCeilingDb !== undefined) requireRange(patch.limiterCeilingDb, -12, 0, 'master.limiterCeilingDb')
    actions.setMaster(patch)
  }
  if (credits != null) {
    const patch = supplied(credits)
    for (const [field, value] of Object.entries(patch)) {
      if (value.length > 4096) throw new Error(`${field} must contain at most 4096 characters.`)
    }
    const state = getState()
    actions.setSongMetadataAndLoop({ ...(state.metadata ?? DEFAULT_SONG_METADATA), ...patch }, state.settings.loop)
  }
  return { lengthTicks: getState().lengthTicks }
}

export function editTempoMap(actions: TimelineActions, state: TimelineState, upsert: TempoInput[], removeTicks: number[]) {
  requireBatch(upsert.length + removeTicks.length, 'tempo event changes')
  const ticks = new Set([...upsert.map(event => event.tick), ...removeTicks])
  if (ticks.size !== upsert.length + removeTicks.length) throw new Error('Each tempo tick must appear once per call.')
  const byTick = new Map(normalizeTempoMap(state.tempoMap, state.settings).map(event => [event.tick, event]))
  for (const tick of removeTicks) {
    if (tick === 0) throw new Error('Use upsert to replace the initial tempo at tick 0.')
    if (!byTick.delete(tick)) throw new Error(`No tempo event exists at tick ${tick}.`)
  }
  for (const input of upsert) {
    const tick = requireRange(input.tick, 0, MAX_TICK, 'tempo tick', true)
    if (input.inheritMeter && input.meter != null) throw new Error('Choose a meter or set inheritMeter.')
    const meter = input.inheritMeter ? undefined : input.meter ?? byTick.get(tick)?.meter
    const event: TempoMapEvent = { tick, bpm: input.bpm, meter }
    byTick.set(tick, event)
  }
  actions.setTempoMap([...byTick.values()])
  return { eventCount: byTick.size }
}
