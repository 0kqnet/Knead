use std::{
    fs::File,
    io::{self, Read, Write},
    net::{Ipv4Addr, SocketAddrV4},
    path::Path,
    sync::{Arc, Mutex},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use axum::{
    extract::Request,
    http::{header, StatusCode},
    middleware::{from_fn, Next},
    response::{IntoResponse, Response},
    Router,
};
use rmcp::{
    handler::server::{router::tool::ToolRouter, wrapper::Parameters},
    model::{CallToolResult, ContentBlock, Implementation, ServerCapabilities, ServerConfig},
    tool, tool_handler, tool_router,
    transport::streamable_http_server::{
        session::never::NeverSessionManager, StreamableHttpServerConfig, StreamableHttpService,
    },
    ServerHandler,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use subtle::ConstantTimeEq;
use tauri::{AppHandle, Emitter, EventTarget, Manager, State, WebviewWindow};
use tokio::{net::TcpListener, sync::oneshot, task::JoinHandle, time::timeout};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use self::tools::{
    AddNotesInput, AddSoundStopsInput, DeleteMarkersInput, EditTempoMapInput, EditTrackInput,
    HistoryInput, MarkersInput, OpenDialogInput, ProjectInput, ReferenceTrackInput, SoundsInput,
    StudioTool, TempoEventsInput, TransportInput, UpdateMarkersInput, UpdateProjectInput,
};

const ADDRESS: SocketAddrV4 = SocketAddrV4::new(Ipv4Addr::LOCALHOST, 39381);
pub(super) const ENABLED_SETTING: &str = "studioMcpEnabled";
const CALL_EVENT: &str = "studio-mcp-call";
const CALL_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Default)]
pub(crate) struct McpState {
    server: tokio::sync::Mutex<Option<RunningServer>>,
    pending: Mutex<Option<PendingCall>>,
}

#[derive(Serialize)]
pub(crate) struct McpConnection {
    enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    token: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StudioCall {
    tool: StudioTool,
    expires_at: u64,
}

#[derive(Deserialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub(crate) enum StudioReply {
    Success { value: Value },
    Failure { error: String },
}

struct PendingCall {
    id: String,
    call: Option<StudioCall>,
    reply: oneshot::Sender<StudioReply>,
    shutdown: CancellationToken,
}

struct PendingGuard<'a> {
    slot: &'a Mutex<Option<PendingCall>>,
    id: &'a str,
}

impl Drop for PendingGuard<'_> {
    fn drop(&mut self) {
        if let Ok(mut pending) = self.slot.lock() {
            if pending.as_ref().is_some_and(|call| call.id == self.id) {
                pending.take();
            }
        }
    }
}

#[derive(Clone)]
struct StudioServer {
    app: AppHandle,
    shutdown: CancellationToken,
    tool_router: ToolRouter<Self>,
}

#[tool_router]
impl StudioServer {
    #[tool(
        description = "Read the active Knead Studio song and a page of tracks. Use its documentId and revision in subsequent calls.",
        annotations(read_only_hint = true, open_world_hint = false)
    )]
    async fn knead_get_project(
        &self,
        Parameters(input): Parameters<ProjectInput>,
    ) -> CallToolResult {
        self.call(StudioTool::GetProject(input)).await
    }

    #[tool(
        description = "List a page of markers from the same active song revision, in project order. Use nextOffset to continue.",
        annotations(read_only_hint = true, open_world_hint = false)
    )]
    async fn knead_list_markers(
        &self,
        Parameters(input): Parameters<MarkersInput>,
    ) -> CallToolResult {
        self.call(StudioTool::ListMarkers(input)).await
    }

    #[tool(
        description = "Read a page of tempo and meter events for the active song. Use nextOffset to continue.",
        annotations(read_only_hint = true, open_world_hint = false)
    )]
    async fn knead_list_tempo_events(
        &self,
        Parameters(input): Parameters<TempoEventsInput>,
    ) -> CallToolResult {
        self.call(StudioTool::ListTempoEvents(input)).await
    }

    #[tool(
        description = "List or search the sound event IDs currently available in the active Studio song, including loaded project instruments.",
        annotations(read_only_hint = true, open_world_hint = false)
    )]
    async fn knead_list_sounds(
        &self,
        Parameters(input): Parameters<SoundsInput>,
    ) -> CallToolResult {
        self.call(StudioTool::ListSounds(input)).await
    }

    #[tool(
        description = "Add notes to an existing unlocked track in the active song. One call is one undoable edit. A stale revision is rejected. Save the song from Studio to persist the edit.",
        annotations(destructive_hint = false, open_world_hint = false)
    )]
    async fn knead_add_notes(
        &self,
        Parameters(input): Parameters<AddNotesInput>,
    ) -> CallToolResult {
        self.call(StudioTool::AddNotes(input)).await
    }

    #[tool(
        description = "Add sound stopper markers to an unlocked track as one undoable edit.",
        annotations(destructive_hint = false, open_world_hint = false)
    )]
    async fn knead_add_sound_stops(
        &self,
        Parameters(input): Parameters<AddSoundStopsInput>,
    ) -> CallToolResult {
        self.call(StudioTool::AddSoundStops(input)).await
    }

    #[tool(
        description = "Edit existing markers as one undoable batch. Set pitch, volume, gateTicks, duration, retriggerInterval, sound, pan, or automation. Move markers by setting tick or trackId.",
        annotations(destructive_hint = false, open_world_hint = false)
    )]
    async fn knead_update_markers(
        &self,
        Parameters(input): Parameters<UpdateMarkersInput>,
    ) -> CallToolResult {
        self.call(StudioTool::UpdateMarkers(input)).await
    }

    #[tool(
        description = "Remove the specified markers from unlocked tracks as one undoable batch.",
        annotations(destructive_hint = true, open_world_hint = false)
    )]
    async fn knead_delete_markers(
        &self,
        Parameters(input): Parameters<DeleteMarkersInput>,
    ) -> CallToolResult {
        self.call(StudioTool::DeleteMarkers(input)).await
    }

    #[tool(
        description = "Add, update, reorder, duplicate or remove a note track. Edit its name, color, gain, pan, mute, solo, lock and collapse state.",
        annotations(destructive_hint = true, open_world_hint = false)
    )]
    async fn knead_edit_track(
        &self,
        Parameters(input): Parameters<EditTrackInput>,
    ) -> CallToolResult {
        self.call(StudioTool::EditTrack(input)).await
    }

    #[tool(
        description = "Change the offset, gain, pan, mute, solo, name, color, lock or collapse state of existing reference audio.",
        annotations(destructive_hint = false, open_world_hint = false)
    )]
    async fn knead_update_reference_track(
        &self,
        Parameters(input): Parameters<ReferenceTrackInput>,
    ) -> CallToolResult {
        self.call(StudioTool::UpdateReferenceTrack(input)).await
    }

    #[tool(
        description = "Edit the active song's initial tempo and meter, loop range, snap, metronome, display, timeline length, master mixer or song credits. Provided changes form one undo step.",
        annotations(destructive_hint = false, open_world_hint = false)
    )]
    async fn knead_update_project(
        &self,
        Parameters(input): Parameters<UpdateProjectInput>,
    ) -> CallToolResult {
        self.call(StudioTool::UpdateProject(input)).await
    }

    #[tool(
        description = "Insert, replace or remove tempo and meter events by tick as one undoable edit.",
        annotations(destructive_hint = false, open_world_hint = false)
    )]
    async fn knead_edit_tempo_map(
        &self,
        Parameters(input): Parameters<EditTempoMapInput>,
    ) -> CallToolResult {
        self.call(StudioTool::EditTempoMap(input)).await
    }

    #[tool(
        description = "Undo or redo one edit in the active song's Studio history. Check canUndo and canRedo in knead_get_project.",
        annotations(destructive_hint = true, open_world_hint = false)
    )]
    async fn knead_history(&self, Parameters(input): Parameters<HistoryInput>) -> CallToolResult {
        self.call(StudioTool::History(input)).await
    }

    #[tool(
        description = "Read the playhead status or control playback. Actions are status, play (or resume), pause, stop and seek.",
        annotations(destructive_hint = false, open_world_hint = false)
    )]
    async fn knead_transport(
        &self,
        Parameters(input): Parameters<TransportInput>,
    ) -> CallToolResult {
        self.call(StudioTool::Transport(input)).await
    }

    #[tool(
        description = "Open a Studio import or export dialog. The user can choose files and settings in the dialog.",
        annotations(destructive_hint = false, open_world_hint = false)
    )]
    async fn knead_open_dialog(
        &self,
        Parameters(input): Parameters<OpenDialogInput>,
    ) -> CallToolResult {
        self.call(StudioTool::OpenDialog(input)).await
    }
}

#[tool_handler(router = self.tool_router)]
impl ServerHandler for StudioServer {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new("knead", env!("CARGO_PKG_VERSION")).with_title("Knead Studio"))
            .with_instructions("Open Knead Studio to work with the active song. Call knead_get_project first to obtain the document ID, revision and track IDs.")
    }
}

impl StudioServer {
    async fn call(&self, tool: StudioTool) -> CallToolResult {
        match self.call_studio(tool).await {
            Ok(StudioReply::Success { value }) => CallToolResult::structured(value),
            Ok(StudioReply::Failure { error }) | Err(error) => {
                CallToolResult::error(vec![ContentBlock::text(error)])
            }
        }
    }

    async fn call_studio(&self, tool: StudioTool) -> Result<StudioReply, String> {
        if self.shutdown.is_cancelled() {
            return Err("The Knead MCP extension is disabled.".into());
        }
        let window = self
            .app
            .get_webview_window("sub")
            .ok_or("Open Knead Studio first.")?;
        if !window.is_visible().unwrap_or(false) {
            return Err("Open Knead Studio first.".into());
        }

        let state = self.app.state::<McpState>();
        let id = Uuid::new_v4().to_string();
        let (reply, receiver) = oneshot::channel();
        {
            let mut pending = state.pending.lock().map_err(|error| error.to_string())?;
            if pending.is_some() {
                return Err(
                    "Knead Studio is processing another MCP call. Retry after it completes.".into(),
                );
            }
            *pending = Some(PendingCall {
                id: id.clone(),
                call: Some(StudioCall {
                    tool,
                    expires_at: now_ms() + CALL_TIMEOUT.as_millis() as u64,
                }),
                reply,
                shutdown: self.shutdown.clone(),
            });
        }
        let _guard = PendingGuard {
            slot: &state.pending,
            id: &id,
        };
        self.app
            .emit_to(EventTarget::webview_window(window.label()), CALL_EVENT, &id)
            .map_err(|error| error.to_string())?;

        tokio::select! {
            _ = self.shutdown.cancelled() => Err("The Knead MCP extension is disabled.".into()),
            result = timeout(CALL_TIMEOUT, receiver) => result
                .map_err(|_| "Knead Studio did not respond. Check that the Studio window is ready.".to_string())?
                .map_err(|_| "Knead Studio closed the MCP call.".into()),
        }
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn read_token(path: &Path) -> io::Result<String> {
    let mut token = String::new();
    File::open(path)?.take(65).read_to_string(&mut token)?;
    if token.len() != 64 || !token.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Invalid Knead MCP token file",
        ));
    }
    Ok(token)
}

fn load_or_create_token(directory: &Path) -> io::Result<String> {
    let path = directory.join("mcp-token");
    match read_token(&path) {
        Ok(token) => return Ok(token),
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        Err(error) => return Err(error),
    }
    let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    let mut file = tempfile::NamedTempFile::new_in(directory)?;
    file.write_all(token.as_bytes())?;
    file.as_file().sync_all()?;
    match file.persist_noclobber(&path) {
        Ok(_) => Ok(token),
        Err(error) if error.error.kind() == io::ErrorKind::AlreadyExists => read_token(&path),
        Err(error) => Err(error.error),
    }
}

async fn authenticate(request: Request, next: Next, token: Arc<str>) -> Response {
    if request.headers().contains_key(header::ORIGIN) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let authorized = request
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split_once(' '))
        .is_some_and(|(scheme, value)| {
            scheme.eq_ignore_ascii_case("bearer")
                && bool::from(value.as_bytes().ct_eq(token.as_bytes()))
        });
    if !authorized {
        return (
            StatusCode::UNAUTHORIZED,
            [(header::WWW_AUTHENTICATE, "Bearer")],
        )
            .into_response();
    }
    next.run(request).await
}

struct RunningServer {
    token: Arc<str>,
    shutdown: CancellationToken,
    task: JoinHandle<io::Result<()>>,
}

impl RunningServer {
    async fn bind(app: &AppHandle) -> Result<Self, String> {
        let listener = TcpListener::bind(ADDRESS)
            .await
            .map_err(|error| format!("Could not listen on {ADDRESS}: {error}"))?;
        let token: Arc<str> = load_or_create_token(&super::app_data_dir(app)?)
            .map_err(|error| format!("Could not load the MCP token: {error}"))?
            .into();
        let shutdown = CancellationToken::new();
        let studio = StudioServer {
            app: app.clone(),
            shutdown: shutdown.clone(),
            tool_router: StudioServer::tool_router(),
        };
        let service = StreamableHttpService::new(
            move || Ok(studio.clone()),
            Arc::new(NeverSessionManager::default()),
            StreamableHttpServerConfig::default()
                .with_legacy_session_mode(false)
                .with_json_response(true)
                .with_allowed_hosts([ADDRESS.to_string()])
                .enforce_origin_validation()
                .with_max_request_body_bytes(64 * 1024)
                .with_cancellation_token(shutdown.clone()),
        );
        let auth_token = token.clone();
        let router =
            Router::new()
                .route_service("/mcp", service)
                .layer(from_fn(move |request, next| {
                    authenticate(request, next, auth_token.clone())
                }));
        let server_shutdown = shutdown.clone();
        let task = tokio::spawn(async move {
            axum::serve(listener, router)
                .with_graceful_shutdown(server_shutdown.cancelled_owned())
                .await
        });
        Ok(Self {
            token,
            shutdown,
            task,
        })
    }

    async fn stop(mut self) {
        self.shutdown.cancel();
        if timeout(Duration::from_secs(1), &mut self.task)
            .await
            .is_err()
        {
            self.task.abort();
            let _ = (&mut self.task).await;
        }
    }
}

impl Drop for RunningServer {
    fn drop(&mut self) {
        self.shutdown.cancel();
        self.task.abort();
    }
}

async fn configure(
    app: &AppHandle,
    state: &McpState,
    enabled: Option<bool>,
) -> Result<McpConnection, String> {
    let mut server = state.server.lock().await;
    let enabled = match enabled {
        Some(enabled) => {
            super::update_settings(app.clone(), json!({ (ENABLED_SETTING): enabled }))?;
            enabled
        }
        None => super::merged_settings(app)?[ENABLED_SETTING]
            .as_bool()
            .unwrap_or(true),
    };
    let mut connection = McpConnection {
        enabled,
        url: None,
        token: None,
        error: None,
    };
    if !enabled {
        if let Some(server) = server.take() {
            server.stop().await;
        }
        return Ok(connection);
    }
    if server
        .as_ref()
        .is_some_and(|server| server.task.is_finished())
    {
        server.take();
    }
    if server.is_none() {
        match RunningServer::bind(app).await {
            Ok(running) => *server = Some(running),
            Err(error) => connection.error = Some(error),
        }
    }
    if let Some(server) = server.as_ref() {
        connection.url = Some(format!("http://{ADDRESS}/mcp"));
        connection.token = Some(server.token.to_string());
    }
    Ok(connection)
}

pub(crate) fn start(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let state = app.state::<McpState>();
        let error = match configure(&app, &state, None).await {
            Ok(connection) => connection.error,
            Err(error) => Some(error),
        };
        if let Some(error) = error {
            eprintln!("Knead MCP: {error}");
        }
    });
}

fn require_studio(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "sub" {
        Ok(())
    } else {
        Err("The Knead MCP extension is managed from Studio.".into())
    }
}

#[tauri::command]
pub(crate) async fn mcp_connection(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, McpState>,
) -> Result<McpConnection, String> {
    require_studio(&window)?;
    configure(&app, &state, None).await
}

#[tauri::command]
pub(crate) async fn mcp_set_enabled(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, McpState>,
    enabled: bool,
) -> Result<McpConnection, String> {
    require_studio(&window)?;
    configure(&app, &state, Some(enabled)).await
}

#[tauri::command]
pub(crate) fn mcp_take_call(
    window: WebviewWindow,
    state: State<'_, McpState>,
    id: String,
) -> Result<Option<StudioCall>, String> {
    require_studio(&window)?;
    if !window.is_visible().unwrap_or(false) {
        return Ok(None);
    }
    let mut pending = state.pending.lock().map_err(|error| error.to_string())?;
    Ok(pending
        .as_mut()
        .filter(|pending| pending.id == id && !pending.shutdown.is_cancelled())
        .and_then(|pending| pending.call.take())
        .filter(|call| call.expires_at > now_ms()))
}

#[tauri::command]
pub(crate) fn mcp_finish_call(
    window: WebviewWindow,
    state: State<'_, McpState>,
    id: String,
    reply: StudioReply,
) -> Result<(), String> {
    require_studio(&window)?;
    let mut pending = state.pending.lock().map_err(|error| error.to_string())?;
    if pending
        .as_ref()
        .is_some_and(|pending| pending.id == id && pending.call.is_none())
    {
        if let Some(pending) = pending.take() {
            let _ = pending.reply.send(reply);
        }
    }
    Ok(())
}
mod tools;
