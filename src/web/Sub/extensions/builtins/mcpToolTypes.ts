import type {
  Keyframe, MasterBus, PanLaw, ReferenceAudioTrack, SnapMode, SongMetadata, TimeDisplay,
  TimelineMeter, TimelineSettings, Track,
} from '../../types/timeline'

interface RevisionInput {
  documentId: string
  revision: string
}

export type Supplied<T> = { [K in keyof T]?: T[K] | null }
type Page = Supplied<{ offset: number, limit: number }>

export type CurveKeyframeInput = Omit<Keyframe, 'handleL' | 'handleR'> & Supplied<Pick<Keyframe, 'handleL' | 'handleR'>>

export type NoteFields = Supplied<{
  soundId: string
  variantIndex: number
  pitch: number
  volume: number
  pan: number
  laneY: number
  duration: number
  gateTicks: number
  retriggerInterval: number
  volumeCurve: CurveKeyframeInput[]
  pitchCurve: CurveKeyframeInput[]
}>

export type NoteInput = NoteFields & { tick: number }
export type MarkerPatch = NoteFields & Supplied<{ tick: number, trackId: string }>

export type TrackPatch = Supplied<Pick<Track, 'name' | 'color' | 'gainDb' | 'pan' | 'muted' | 'solo' | 'locked' | 'collapsed'>>
export type ReferencePatch = TrackPatch & Supplied<Pick<ReferenceAudioTrack, 'offsetTicks'>>
export type TrackEdit =
  | ({ op: 'add' } & Supplied<{ afterId: string, properties: TrackPatch }>)
  | { op: 'update', trackId: string, properties: TrackPatch }
  | { op: 'move', trackId: string, toIndex: number }
  | { op: 'duplicate', trackId: string }
  | { op: 'remove', trackId: string }

export type SettingsPatch = Supplied<{
  bpm: number
  timeSignature: TimelineMeter
  panLaw: PanLaw
  timeDisplay: TimeDisplay
  snap: Supplied<{ mode: SnapMode, tickStep: number, beatDivision: number }>
  loop: Supplied<TimelineSettings['loop']>
  metronomeEnabled: boolean
  metronomeVolume: number
}>

export type CreditsPatch = Supplied<Pick<SongMetadata, 'title' | 'author' | 'originalAuthor' | 'description'>>
export type ProjectEdit = Supplied<{
  lengthTicks: number
  settings: SettingsPatch
  master: Supplied<MasterBus>
  credits: CreditsPatch
}>

export type TempoInput = { tick: number, bpm: number } & Supplied<{ meter: TimelineMeter, inheritMeter: boolean }>
export type SoundStopInput = { tick: number } & Supplied<{ laneY: number, startTrack: number, endTrack: number }>
export type TransportAction = 'status' | 'play' | 'pause' | 'stop' | 'seek'
export type StudioDialog = 'audio_export' | 'command_export' | 'note_block_build' | 'nbs' | 'nbp' | 'midi' | 'resource_pack'

export type McpStudioTool =
  | { name: 'get_project', arguments: Supplied<{ trackOffset: number, trackLimit: number }> }
  | { name: 'list_markers', arguments: RevisionInput & Page & Supplied<{ trackId: string, includeCurves: boolean }> }
  | { name: 'list_tempo_events', arguments: RevisionInput & Page }
  | { name: 'list_sounds', arguments: RevisionInput & Page & Supplied<{ query: string }> }
  | { name: 'add_notes', arguments: RevisionInput & { trackId: string, notes: NoteInput[] } }
  | { name: 'add_sound_stops', arguments: RevisionInput & { trackId: string, stops: SoundStopInput[] } }
  | { name: 'update_markers', arguments: RevisionInput & { updates: { id: string, patch: MarkerPatch }[] } }
  | { name: 'delete_markers', arguments: RevisionInput & { markerIds: string[] } }
  | { name: 'edit_track', arguments: RevisionInput & { edit: TrackEdit } }
  | { name: 'update_reference_track', arguments: RevisionInput & { trackId: string, properties: ReferencePatch } }
  | { name: 'update_project', arguments: RevisionInput & ProjectEdit }
  | { name: 'edit_tempo_map', arguments: RevisionInput & Supplied<{ upsert: TempoInput[], removeTicks: number[] }> }
  | { name: 'history', arguments: RevisionInput & { action: 'undo' | 'redo' } }
  | { name: 'transport', arguments: RevisionInput & { action: TransportAction } & Supplied<{ tick: number }> }
  | { name: 'open_dialog', arguments: RevisionInput & { dialog: StudioDialog } }
