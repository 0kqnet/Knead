use rmcp::schemars::{self, JsonSchema};
use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct ProjectInput {
    /// Offset into the tracks, starting at zero.
    #[schemars(range(max = 1_000_000))]
    track_offset: Option<u32>,
    /// Number of tracks to return (default 50).
    #[schemars(range(min = 1, max = 100))]
    track_limit: Option<u32>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct MarkersInput {
    /// Active document ID returned by knead_get_project.
    document_id: String,
    /// Current song revision returned by knead_get_project or the last edit.
    revision: String,
    /// Filter by track ID, or omit for all tracks.
    track_id: Option<String>,
    /// Offset into the matching markers, starting at zero.
    #[schemars(range(max = 250_000))]
    offset: Option<u32>,
    /// Page size, up to 100 markers normally or 20 with includeCurves.
    #[schemars(range(min = 1, max = 100))]
    limit: Option<u32>,
    /// Include volume and pitch keyframes for each marker.
    include_curves: Option<bool>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct TempoEventsInput {
    document_id: String,
    revision: String,
    /// Offset into the events, starting at zero.
    #[schemars(range(max = 32_768))]
    offset: Option<u32>,
    /// Number of events to return (default 50).
    #[schemars(range(min = 1, max = 100))]
    limit: Option<u32>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct SoundsInput {
    document_id: String,
    revision: String,
    /// Optional case-insensitive substring of a sound event ID.
    #[schemars(length(max = 256))]
    query: Option<String>,
    #[schemars(range(max = 1_000_000))]
    offset: Option<u32>,
    #[schemars(range(min = 1, max = 100))]
    limit: Option<u32>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
enum Interpolation {
    Linear,
    Bezier,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct CurveHandle {
    /// Tick offset relative to the keyframe.
    dt: f64,
    /// Value offset relative to the keyframe.
    dv: f64,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CurveKeyframe {
    /// Position relative to the marker, in ascending order. Single-shot curves use a 20 tick span.
    #[schemars(range(min = 0))]
    tick: f64,
    value: f64,
    interpolation: Interpolation,
    handle_l: Option<CurveHandle>,
    handle_r: Option<CurveHandle>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NoteInput {
    /// Position in project ticks, starting at zero.
    #[schemars(range(max = 10_000_000))]
    tick: u32,
    /// Minecraft sound event ID (default: block.note_block.harp).
    #[schemars(length(min = 1, max = 256))]
    sound_id: Option<String>,
    /// Sound variation index. -1 chooses a variation automatically.
    #[schemars(range(min = -1, max = 10_000))]
    variant_index: Option<i32>,
    /// Playback pitch ratio. Use 2^(semitones / 12) to transpose from the source pitch.
    #[schemars(range(min = 0.001953125, max = 256))]
    pitch: Option<f64>,
    #[schemars(range(min = 0, max = 1))]
    volume: Option<f64>,
    #[schemars(range(min = -1, max = 1))]
    pan: Option<f64>,
    /// Vertical position within the track, from 0 to 1.
    #[schemars(range(min = 0, max = 1))]
    lane_y: Option<f64>,
    /// Retrigger span in ticks. Zero is a single shot.
    #[schemars(range(max = 10_000_000))]
    duration: Option<u32>,
    /// Cut each voice off after this many ticks. Zero lets the sample finish naturally.
    #[schemars(range(max = 10_000_000))]
    gate_ticks: Option<u32>,
    /// Ticks between triggers within duration (default 1).
    #[schemars(range(min = 1, max = 10_000_000))]
    retrigger_interval: Option<u32>,
    #[schemars(length(max = 128))]
    volume_curve: Option<Vec<CurveKeyframe>>,
    #[schemars(length(max = 128))]
    pitch_curve: Option<Vec<CurveKeyframe>>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct AddNotesInput {
    document_id: String,
    revision: String,
    /// ID of an existing, unlocked track returned by knead_get_project.
    track_id: String,
    #[schemars(length(min = 1, max = 128))]
    notes: Vec<NoteInput>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SoundStop {
    #[schemars(range(max = 10_000_000))]
    tick: u32,
    #[schemars(range(min = 0, max = 1))]
    lane_y: Option<f64>,
    /// One-based first track in the range. Omit both endpoints to stop all tracks.
    #[schemars(range(min = 1, max = 32_767))]
    start_track: Option<u16>,
    /// One-based last track in the range, inclusive.
    #[schemars(range(min = 1, max = 32_767))]
    end_track: Option<u16>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct AddSoundStopsInput {
    document_id: String,
    revision: String,
    /// Unlocked track on which to place the stoppers.
    track_id: String,
    #[schemars(length(min = 1, max = 128))]
    stops: Vec<SoundStop>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MarkerPatch {
    /// Move the marker to this unlocked track.
    track_id: Option<String>,
    #[schemars(range(max = 10_000_000))]
    tick: Option<u32>,
    #[schemars(length(min = 1, max = 256))]
    sound_id: Option<String>,
    #[schemars(range(min = -1, max = 10_000))]
    variant_index: Option<i32>,
    /// Playback pitch ratio. Set pitchCurve to [] to clear existing automation.
    #[schemars(range(min = 0.001953125, max = 256))]
    pitch: Option<f64>,
    /// Note volume. Set volumeCurve to [] to clear existing automation.
    #[schemars(range(min = 0, max = 1))]
    volume: Option<f64>,
    #[schemars(range(min = -1, max = 1))]
    pan: Option<f64>,
    #[schemars(range(min = 0, max = 1))]
    lane_y: Option<f64>,
    /// Retrigger span in ticks. Zero selects single shot. Existing curves resize with this span.
    #[schemars(range(max = 10_000_000))]
    duration: Option<u32>,
    /// Voice cutoff length in ticks. Zero gives the sample its natural tail.
    #[schemars(range(max = 10_000_000))]
    gate_ticks: Option<u32>,
    #[schemars(range(min = 1, max = 10_000_000))]
    retrigger_interval: Option<u32>,
    /// Full replacement keyframes. Use an empty array to clear the curve.
    #[schemars(length(max = 128))]
    volume_curve: Option<Vec<CurveKeyframe>>,
    /// Full replacement keyframes. Use an empty array to clear the curve.
    #[schemars(length(max = 128))]
    pitch_curve: Option<Vec<CurveKeyframe>>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct MarkerUpdate {
    /// Marker ID returned by knead_list_markers or a marker creation tool.
    id: String,
    patch: MarkerPatch,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct UpdateMarkersInput {
    document_id: String,
    revision: String,
    #[schemars(length(min = 1, max = 128))]
    updates: Vec<MarkerUpdate>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct DeleteMarkersInput {
    document_id: String,
    revision: String,
    #[schemars(length(min = 1, max = 128))]
    marker_ids: Vec<String>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
enum TrackColor {
    Blue,
    Cyan,
    Green,
    Yellow,
    Orange,
    Red,
    Pink,
    Purple,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TrackProperties {
    #[schemars(length(min = 1, max = 256))]
    name: Option<String>,
    color: Option<TrackColor>,
    #[schemars(range(min = -60, max = 12))]
    gain_db: Option<f64>,
    #[schemars(range(min = -1, max = 1))]
    pan: Option<f64>,
    muted: Option<bool>,
    solo: Option<bool>,
    locked: Option<bool>,
    collapsed: Option<bool>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(
    tag = "op",
    rename_all = "lowercase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum TrackEdit {
    Add {
        /// Insert after this track, or omit to append.
        after_id: Option<String>,
        properties: Option<TrackProperties>,
    },
    Update {
        track_id: String,
        properties: TrackProperties,
    },
    Move {
        track_id: String,
        /// Zero-based destination index in the track list.
        to_index: u32,
    },
    Duplicate {
        track_id: String,
    },
    /// Remove the track and its markers. The song requires at least one note track.
    Remove {
        track_id: String,
    },
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct EditTrackInput {
    document_id: String,
    revision: String,
    edit: TrackEdit,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ReferenceProperties {
    #[schemars(length(min = 1, max = 256))]
    name: Option<String>,
    color: Option<TrackColor>,
    #[schemars(range(min = -60, max = 12))]
    gain_db: Option<f64>,
    #[schemars(range(min = -1, max = 1))]
    pan: Option<f64>,
    muted: Option<bool>,
    solo: Option<bool>,
    locked: Option<bool>,
    collapsed: Option<bool>,
    #[schemars(range(max = 10_000_000))]
    offset_ticks: Option<u32>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct ReferenceTrackInput {
    document_id: String,
    revision: String,
    /// Reference track ID from knead_get_project.referenceTracks.
    track_id: String,
    properties: ReferenceProperties,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Meter {
    #[schemars(range(min = 1, max = 16))]
    numerator: u8,
    /// One of 2, 4, 8 or 16.
    denominator: u8,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "kebab-case")]
enum PanLaw {
    Cascade,
    NbsAverage,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
enum TimeDisplay {
    Ticks,
    Seconds,
    Bars,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
enum SnapMode {
    Off,
    Tick,
    Beat,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SnapProperties {
    mode: Option<SnapMode>,
    /// One of 1, 2, 5, 10 or 20 ticks.
    tick_step: Option<u8>,
    /// One of 1, 2, 4, 8 or 16 divisions.
    beat_division: Option<u8>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct LoopProperties {
    enabled: Option<bool>,
    start_tick: Option<u32>,
    end_tick: Option<u32>,
    /// Repeats after the first pass. Zero means infinite.
    max_loop_count: Option<u8>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SettingsProperties {
    /// Initial BPM. Check bpmLimits in knead_get_project for the song's range.
    bpm: Option<f64>,
    time_signature: Option<Meter>,
    pan_law: Option<PanLaw>,
    time_display: Option<TimeDisplay>,
    snap: Option<SnapProperties>,
    #[serde(rename = "loop")]
    loop_range: Option<LoopProperties>,
    metronome_enabled: Option<bool>,
    #[schemars(range(min = 0, max = 1))]
    metronome_volume: Option<f64>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MasterProperties {
    #[schemars(range(min = -60, max = 12))]
    gain_db: Option<f64>,
    limiter_enabled: Option<bool>,
    #[schemars(range(min = -12, max = 0))]
    limiter_ceiling_db: Option<f64>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Credits {
    #[schemars(length(max = 4096))]
    title: Option<String>,
    #[schemars(length(max = 4096))]
    author: Option<String>,
    #[schemars(length(max = 4096))]
    original_author: Option<String>,
    #[schemars(length(max = 4096))]
    description: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct UpdateProjectInput {
    document_id: String,
    revision: String,
    /// Timeline length in ticks. Studio retains the length required by the arrangement.
    #[schemars(range(min = 1, max = 10_000_000))]
    length_ticks: Option<u32>,
    settings: Option<SettingsProperties>,
    master: Option<MasterProperties>,
    credits: Option<Credits>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TempoEvent {
    #[schemars(range(max = 10_000_000))]
    tick: u32,
    bpm: f64,
    /// Omit to preserve an existing event's meter, or inherit the prior meter for a new event.
    meter: Option<Meter>,
    /// Clear this event's meter override so it inherits the prior meter.
    inherit_meter: Option<bool>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct EditTempoMapInput {
    document_id: String,
    revision: String,
    /// Insert or replace events by tick, including tick zero.
    #[schemars(length(max = 128))]
    upsert: Option<Vec<TempoEvent>>,
    /// Remove existing events by tick. Tick zero is the initial tempo.
    #[schemars(length(max = 128))]
    remove_ticks: Option<Vec<u32>>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
enum HistoryAction {
    Undo,
    Redo,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct HistoryInput {
    document_id: String,
    revision: String,
    action: HistoryAction,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
enum TransportAction {
    Status,
    Play,
    Pause,
    Stop,
    Seek,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct TransportInput {
    document_id: String,
    revision: String,
    action: TransportAction,
    /// Position in project ticks for seek. Check lengthTicks in knead_get_project.
    #[schemars(range(min = 0))]
    tick: Option<f64>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
enum StudioDialog {
    AudioExport,
    CommandExport,
    NoteBlockBuild,
    Nbs,
    Nbp,
    Midi,
    ResourcePack,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct OpenDialogInput {
    document_id: String,
    revision: String,
    dialog: StudioDialog,
}

#[derive(Serialize)]
#[serde(tag = "name", content = "arguments", rename_all = "snake_case")]
pub(super) enum StudioTool {
    GetProject(ProjectInput),
    ListMarkers(MarkersInput),
    ListTempoEvents(TempoEventsInput),
    ListSounds(SoundsInput),
    AddNotes(AddNotesInput),
    AddSoundStops(AddSoundStopsInput),
    UpdateMarkers(UpdateMarkersInput),
    DeleteMarkers(DeleteMarkersInput),
    EditTrack(EditTrackInput),
    UpdateReferenceTrack(ReferenceTrackInput),
    UpdateProject(UpdateProjectInput),
    EditTempoMap(EditTempoMapInput),
    History(HistoryInput),
    Transport(TransportInput),
    OpenDialog(OpenDialogInput),
}
