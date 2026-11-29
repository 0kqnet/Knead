import { createTimelineActions, timelineHistoryReducer, type GuardedTimelineEdit, type TimelineHistory } from '../../hooks/useTimeline'
import {
  DEFAULT_RETRIGGER_INTERVAL,
  MAX_TIMELINE_MARKERS,
  MINECRAFT_TICKS_PER_SECOND,
  isSoundStopMarker,
  type Marker,
  type TimelineState,
} from '../../types/timeline'
import { normalizeTempoMap, tempoBpmLimits, tempoMapEventLimit } from '../../utils/tempoMap'
import {
  addNotes, addSoundStops, deleteMarkers, editTempoMap, editTrack, updateMarkers, updateProject, updateReferenceTrack,
} from './mcpEdits'
import type { McpStudioTool, StudioDialog } from './mcpToolTypes'

export type { McpStudioTool } from './mcpToolTypes'
export const MCP_EXTENSION_ID = 'knead.mcp'

export interface McpConnection {
  enabled: boolean
  url?: string
  token?: string
  error?: string
}

export type McpStudioReply =
  | { status: 'success', value: object }
  | { status: 'failure', error: string }

export interface McpApi {
  connection: () => Promise<McpConnection>
  setEnabled: (enabled: boolean) => Promise<McpConnection>
  onCall: (handler: (id: string) => void) => Promise<() => void>
  takeCall: (id: string) => Promise<{ tool: McpStudioTool, expiresAt: number } | null>
  finishCall: (id: string, reply: McpStudioReply) => Promise<void>
}

export interface McpStudioSnapshot {
  documentId: string
  revision: string
  displayName: string
  history: TimelineHistory
  dirty: boolean
  editingBlocked: boolean
  getEditor?: () => McpStudioEditor | null
}

export interface McpStudioEditor {
  documentId: string
  soundIds: readonly string[]
  getCurrentTick: () => number
  isPlaying: boolean
  isPaused: boolean
  editingBlocked: boolean
  play: () => void
  pause: () => void
  stop: () => void
  seek: (tick: number) => void
  openDialog: (dialog: StudioDialog) => void
}

type CommitEdit = (edit: GuardedTimelineEdit['edit'], expectedResult: TimelineState) => string

export function mcpClientConfiguration(url: string, token: string): string {
  return JSON.stringify({
    mcpServers: {
      knead: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } },
    },
  }, null, 2)
}

function page<T>(items: readonly T[], offset: number, limit: number, maxOffset: number, maxLimit = 100) {
  if (!Number.isInteger(offset) || offset < 0 || offset > maxOffset) {
    throw new Error(`Offset must be an integer between 0 and ${maxOffset}.`)
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > maxLimit) {
    throw new Error(`Page size must be an integer between 1 and ${maxLimit}.`)
  }
  const end = offset + limit
  return { items: items.slice(offset, end), nextOffset: end < items.length ? end : null }
}

function shortText(value: string, maxLength: number): string {
  // Keep the last UTF-16 pair intact for the native JSON reader.
  return value.slice(0, maxLength).replace(/[\uD800-\uDBFF]$/u, '')
}

function projectInfo(
  snapshot: McpStudioSnapshot,
  { trackOffset, trackLimit }: Extract<McpStudioTool, { name: 'get_project' }>['arguments'],
) {
  const { history, documentId, revision, displayName, dirty } = snapshot
  const state = history.current
  const tracks = page(state.tracks, trackOffset ?? 0, trackLimit ?? 50, 1_000_000)
  const { title, author, originalAuthor, description } = state.metadata ?? {}
  return {
    documentId,
    revision,
    title: shortText(title || displayName, 256),
    targetVersion: shortText(state.targetVersion, 64),
    lengthTicks: state.lengthTicks,
    bpm: state.settings.bpm,
    bpmLimits: tempoBpmLimits(state.settings),
    timeSignature: state.settings.timeSignature,
    ticksPerQuarter: state.settings.ticksPerQuarter ?? null,
    ticksPerSecond: state.settings.ticksPerQuarter === undefined ? MINECRAFT_TICKS_PER_SECOND : null,
    tempoEventCount: normalizeTempoMap(state.tempoMap, state.settings).length,
    settings: state.settings,
    master: state.master,
    credits: {
      title: shortText(title ?? '', 256),
      author: shortText(author ?? '', 256),
      originalAuthor: shortText(originalAuthor ?? '', 256),
      description: shortText(description ?? '', 4096),
    },
    markerCount: state.markers.length,
    trackCount: state.tracks.length,
    tracks: tracks.items.map(({ id, name, color, gainDb, pan, muted, solo, locked, collapsed }) => ({
      id, name: shortText(name, 256), color, gainDb, pan, muted, solo, locked, collapsed,
    })),
    nextTrackOffset: tracks.nextOffset,
    referenceTracks: (state.referenceAudio ?? []).map(({
      id, name, color, gainDb, pan, muted, solo, locked, collapsed, offsetTicks, durationSeconds,
    }) => ({ id, name: shortText(name, 256), color, gainDb, pan, muted, solo, locked, collapsed, offsetTicks, durationSeconds })),
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    dirty,
  }
}

function markerInfo(marker: Marker, includeCurves: boolean) {
  return {
    id: marker.id,
    trackId: marker.trackId,
    tick: marker.tick,
    kind: isSoundStopMarker(marker) ? 'sound-stop' : 'note',
    action: marker.action,
    soundId: marker.soundId,
    variantIndex: marker.variantIndex,
    volume: marker.volume,
    pitch: marker.pitch,
    pan: marker.pan ?? 0,
    laneY: marker.laneY ?? null,
    gateTicks: marker.gateTicks ?? 0,
    duration: marker.duration ?? 0,
    retriggerInterval: marker.retriggerInterval ?? DEFAULT_RETRIGGER_INTERVAL,
    hasVolumeCurve: marker.volumeCurve !== undefined,
    hasPitchCurve: marker.pitchCurve !== undefined,
    ...(includeCurves && { volumeCurve: marker.volumeCurve?.keyframes ?? [], pitchCurve: marker.pitchCurve?.keyframes ?? [] }),
  }
}

function listMarkers(
  state: TimelineState,
  { trackId, offset, limit, includeCurves }: Extract<McpStudioTool, { name: 'list_markers' }>['arguments'],
) {
  if (trackId != null && !state.tracks.some(track => track.id === trackId)) {
    throw new Error('The requested track does not exist in the active song.')
  }
  const matching = trackId == null ? state.markers : state.markers.filter(marker => marker.trackId === trackId)
  const markers = page(matching, offset ?? 0, limit ?? (includeCurves ? 20 : 50), MAX_TIMELINE_MARKERS, includeCurves ? 20 : 100)
  return { markers: markers.items.map(marker => markerInfo(marker, includeCurves === true)), nextOffset: markers.nextOffset }
}

function activeEditor(snapshot: McpStudioSnapshot): McpStudioEditor {
  const editor = snapshot.getEditor?.()
  if (!editor || editor.documentId !== snapshot.documentId) throw new Error('Wait until the active Studio editor is ready.')
  return editor
}

export function runMcpStudioTool(tool: McpStudioTool, snapshot: McpStudioSnapshot, commit: CommitEdit): object {
  const { documentId, revision, history } = snapshot
  const state = history.current
  if (tool.name === 'get_project') return projectInfo(snapshot, tool.arguments)

  if (tool.arguments.documentId !== documentId || tool.arguments.revision !== revision) {
    throw new Error('The active song or its revision changed. Call knead_get_project again.')
  }
  if (tool.name === 'list_markers') return listMarkers(state, tool.arguments)
  if (tool.name === 'list_tempo_events') {
    const { offset, limit } = tool.arguments
    const events = page(normalizeTempoMap(state.tempoMap, state.settings), offset ?? 0, limit ?? 50, tempoMapEventLimit(state.settings))
    return { events: events.items, nextOffset: events.nextOffset }
  }
  if (tool.name === 'list_sounds') {
    const { query, offset, limit } = tool.arguments
    if (query != null && query.length > 256) throw new Error('Sound search queries can contain up to 256 characters.')
    const sounds = activeEditor(snapshot).soundIds
    const search = query?.trim().toLowerCase()
    const matching = search ? sounds.filter(sound => sound.toLowerCase().includes(search)) : sounds
    const result = page(matching, offset ?? 0, limit ?? 50, 1_000_000)
    return { soundIds: result.items, total: matching.length, nextOffset: result.nextOffset }
  }
  if (tool.name === 'transport' && tool.arguments.action === 'status') {
    const editor = activeEditor(snapshot)
    return { tick: editor.getCurrentTick(), isPlaying: editor.isPlaying, isPaused: editor.isPaused }
  }
  if (snapshot.editingBlocked || snapshot.getEditor?.()?.editingBlocked) {
    throw new Error('Finish the current Studio operation before editing the song.')
  }

  if (tool.name === 'transport') {
    const { action, tick } = tool.arguments
    const editor = activeEditor(snapshot)
    if (action === 'seek') {
      if (tick == null || !Number.isFinite(tick) || tick < 0 || tick > state.lengthTicks) {
        throw new Error(`Seek tick must be between 0 and ${state.lengthTicks}.`)
      }
      editor.seek(tick)
    }
    else if (action !== 'status') editor[action]()
    return { action, tick: editor.getCurrentTick() }
  }
  if (tool.name === 'open_dialog') {
    const { dialog } = tool.arguments
    activeEditor(snapshot).openDialog(dialog)
    return { dialog }
  }

  if (tool.name === 'history') {
    const { action } = tool.arguments
    const next = action === 'undo' ? history.past.at(-1) : history.future[0]
    return next ? { revision: commit({ type: action }, next), changed: true } : { revision, changed: false }
  }

  // Prepare every change against a private history and publish the finished state as one edit.
  let staged: TimelineHistory = { current: state, past: [], future: [], txSnapshot: state }
  const actions = createTimelineActions((action) => {
    staged = timelineHistoryReducer(staged, action)
  })
  const value = (() => {
    switch (tool.name) {
      case 'add_notes': return addNotes(actions, state, tool.arguments.trackId, tool.arguments.notes)
      case 'add_sound_stops': return addSoundStops(actions, state, tool.arguments.trackId, tool.arguments.stops)
      case 'update_markers': return updateMarkers(actions, state, tool.arguments.updates)
      case 'delete_markers': return deleteMarkers(actions, state, tool.arguments.markerIds)
      case 'edit_track': return editTrack(actions, state, tool.arguments.edit)
      case 'update_reference_track': return updateReferenceTrack(actions, state, tool.arguments.trackId, tool.arguments.properties)
      case 'update_project': return updateProject(actions, () => staged.current, tool.arguments)
      case 'edit_tempo_map': return editTempoMap(actions, state, tool.arguments.upsert ?? [], tool.arguments.removeTicks ?? [])
    }
  })()
  return { ...value, revision: commit({ type: 'setState', state: staged.current }, staged.current) }
}
