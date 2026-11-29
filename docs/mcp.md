# Knead Studio MCP

Kneadのデスクトップ版には、既定で有効なAIエージェント向けMCP拡張が含まれています。
Studioで曲を開き、「ツール」→「拡張」から「AIエージェント向けMCP」の「MCP接続設定をコピー」を選びます。
コピーした設定を、同じ端末上のMCPクライアントに登録してください。
設定形式が異なるクライアントでは、Streamable HTTPを選び、次のURLとヘッダーを登録します。

```text
URL: http://127.0.0.1:39381/mcp
Authorization: Bearer <コピーした設定に含まれるトークン>
```

接続先はこの端末のループバックに限定されます。トークンはKneadの設定ディレクトリに保存され、
アプリを再起動しても同じ接続設定が使えます。Studioの拡張画面から無効化できます。

## エージェントが使えるツール

| ツール | 操作 |
| --- | --- |
| `knead_get_project` | アクティブな曲のトラック、ミキサー、各種設定、曲情報、Undo・Redoの可否を取得する |
| `knead_list_markers` | マーカーを一覧で取得する。`trackId` で絞り込み、`includeCurves` で音量・ピッチカーブも取得できる |
| `knead_list_sounds` | 読み込み済みの音源IDを取得する。`query` で部分一致検索できる |
| `knead_add_notes` | ノートを追加する。ピッチ、音量、ゲート、長さ、パン、カーブなどを指定できる |
| `knead_update_markers` | 既存のマーカーを編集・移動する。ノートのピッチ、音量、ゲート、長さなどをまとめて変更できる |
| `knead_delete_markers` | 指定したマーカーを削除する |
| `knead_add_sound_stops` | 全体または指定範囲の音を止めるSound Stopperを置く |
| `knead_edit_track` | トラックの追加、複製、並べ替え、削除、名前・色・ゲイン・パン・ミュート・ソロ・ロックの変更を行う |
| `knead_update_reference_track` | 読み込み済みの参照音声トラックの開始位置やミキサー設定を変更する |
| `knead_update_project` | タイムラインの長さ、初期テンポと拍子、ループ、スナップ、メトロノーム、マスター、曲情報を変更する |
| `knead_list_tempo_events` | テンポマップのテンポ・拍子の変化点を取得する |
| `knead_edit_tempo_map` | テンポ・拍子の変化点を `upsert` で追加・更新し、`removeTicks` で削除する |
| `knead_history` | `undo` または `redo` で現在の曲の履歴を1操作分戻す・進める |
| `knead_transport` | `status`、`play`、`pause`、`stop`、`seek` で再生状態と再生位置を確認・操作する |
| `knead_open_dialog` | 音声・コマンド・音ブロック構造・NBS・NBP・MIDI・リソースパックの既存ダイアログを開く |

`knead_get_project` が返す `documentId` と `revision` を、以降の呼び出しに使います。
編集後は返された `revision` を使います。Studioで曲を切り替えたり編集したりしてリビジョンが変わった場合は、もう一度 `knead_get_project` を呼び出します。
一覧の続きは `nextOffset` を `offset` に指定します。曲情報のトラック一覧では `nextTrackOffset` と `trackOffset` を使います。カーブ付きのマーカー取得は1ページにつき最大20件です。
ダイアログや編集操作が進行中の場合は、完了してからMCPで編集します。

## ノートの調整

`knead_update_markers` の例です。`knead_list_markers` が返す `id` を使い、変更する項目だけを `patch` に指定します。

```json
{
  "documentId": "<開いている曲のID>",
  "revision": "<最新のリビジョン>",
  "updates": [
    { "id": "<ノートのID>", "patch": { "pitch": 1.5, "volume": 0.8, "gateTicks": 12 } },
    { "id": "<別のノートのID>", "patch": { "tick": 40, "duration": 24, "retriggerInterval": 8 } }
  ]
}
```

- `pitch` は再生倍率です。半音単位の移調には `2^(半音数/12)` を使います。`volume` は0〜1です。
- `gateTicks` は発音ごとの再生時間で、0で音源本来の長さになります。`duration` はリトリガーを続ける範囲で、0で単発になります。
- `pitchCurve` と `volumeCurve` は相対ティック順のキーフレーム配列です。空配列でカーブを解除します。カーブを維持したまま `duration` を変えると、キーフレーム位置が新しい長さに合わせて調整されます。対象ノートを一定のピッチや音量で鳴らすには、値を変え、自動化カーブも解除します。
- ノート追加・編集・削除は1回につき最大128件です。1回の呼び出しで行った変更はまとめてUndoできます。ロック済みトラックのノートは、ロックを解除してから編集します。

## 曲とトラックの操作

`knead_edit_track` の `edit.op` には `add`、`update`、`move`、`duplicate`、`remove` を指定できます。
たとえば `{"op":"update","trackId":"<ID>","properties":{"gainDb":-6,"pan":0.25}}` でミックスを調整します。
初期テンポやループは `knead_update_project.settings`、マスターゲインやリミッターは `knead_update_project.master` で変更します。
テンポマップでは `upsert` に `{"tick":120,"bpm":140,"meter":{"numerator":3,"denominator":4}}` のように指定します。
既存イベントのBPMだけを変更すると拍子は維持されます。`inheritMeter` を `true` にすると前の拍子を引き継ぎます。

変更をファイルに残すときはStudioの「保存」を使います。入出力の対象ファイルと書き出し設定はStudioのダイアログで選びます。

## English quick start

Open a song in the Knead desktop app and go to **Tools → Extensions**, then select **Copy MCP configuration** under **AI Agent MCP**.
Register the URL and bearer token in a local MCP client using Streamable HTTP. Start with `knead_get_project`,
then use its document ID and revision to read markers, batch-edit notes, mix tracks, update tempo, or control playback.
For note length, use `gateTicks` to cut off a voice or `duration` to control the retrigger span. Each batch is one Studio undo step.
Use Studio's Save command to persist the song and its import or export dialogs to select files and settings.
[MCP transport specification](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports)
