// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { McpStudioReply, McpStudioTool } from '../extensions/builtins/mcp'
import { isStudioDocumentDirty } from '../types/studioDocuments'
import { parse, serialize } from '../utils/timelineIO'
import { useStudioDocuments } from './useStudioDocuments'
import { useStudioMcp } from './useStudioMcp'

const originalApi = Object.getOwnPropertyDescriptor(window, 'myAPI')

afterEach(() => {
  cleanup()
  if (originalApi) Object.defineProperty(window, 'myAPI', originalApi)
  else Reflect.deleteProperty(window, 'myAPI')
})

function mountStudio() {
  let receiveCall: (id: string) => void = () => undefined
  const takeCall = vi.fn()
  const finishCall = vi.fn<(id: string, reply: McpStudioReply) => Promise<void>>().mockResolvedValue(undefined)
  Object.defineProperty(window, 'myAPI', {
    configurable: true,
    value: {
      mcp: {
        onCall: async (handler: typeof receiveCall) => {
          receiveCall = handler
          return () => undefined
        },
        takeCall,
        finishCall,
      },
    },
  })

  const { result } = renderHook(() => {
    const workspace = useStudioDocuments()
    const { activeDocument } = workspace
    useStudioMcp({
      documentId: activeDocument.id,
      displayName: activeDocument.displayName,
      history: activeDocument.history,
      dirty: isStudioDocumentDirty(activeDocument),
      editorReady: true,
      editingBlocked: activeDocument.history.txSnapshot !== null,
      dispatchEdit: action => workspace.dispatchTimeline(activeDocument.id, action),
    })
    return workspace
  })

  const call = async (tool: McpStudioTool, expiresAt = Date.now() + 5_000): Promise<McpStudioReply> => {
    const id = `call-${takeCall.mock.calls.length + 1}`
    takeCall.mockResolvedValueOnce({ tool, expiresAt })
    await act(async () => receiveCall(id))
    const reply = finishCall.mock.lastCall
    if (!reply || reply[0] !== id) throw new Error('The Studio did not reply to the MCP call')
    return reply[1]
  }

  const getProject = async () => {
    const reply = await call({ name: 'get_project', arguments: {} })
    if (reply.status === 'failure') throw new Error(reply.error)
    return reply.value as { documentId: string, revision: string, tracks: { id: string }[] }
  }
  const success = async <T extends object>(tool: McpStudioTool) => {
    const reply = await call(tool)
    if (reply.status === 'failure') throw new Error(reply.error)
    return reply.value as T
  }
  return { result, call, getProject, success }
}

describe('Studio MCP bridge', () => {
  it('adds one undoable batch, reads its markers, and rejects retries with an old revision', async () => {
    const { result, call, getProject } = mountStudio()
    const { documentId, revision, tracks: [track] } = await getProject()
    const add: McpStudioTool = {
      name: 'add_notes',
      arguments: { documentId, revision, trackId: track.id, notes: [{ tick: 5 }, { tick: 10, pitch: 1.25 }] },
    }
    const reply = await call(add)
    expect(reply.status).toBe('success')
    if (reply.status !== 'success') throw new Error(reply.error)
    const updated = reply.value as { markerIds: string[], revision: string }
    expect(updated.revision).not.toBe(revision)
    expect(updated.markerIds).toHaveLength(2)
    expect(isStudioDocumentDirty(result.current.activeDocument)).toBe(true)
    expect(await call({
      name: 'list_markers',
      arguments: { documentId, revision: updated.revision, limit: 1 },
    })).toMatchObject({
      status: 'success',
      value: { markers: [{ id: updated.markerIds[0], tick: 5, soundId: 'block.note_block.harp' }], nextOffset: 1 },
    })
    expect(await call(add)).toMatchObject({ status: 'failure', error: expect.stringContaining('revision changed') })

    act(() => result.current.activeTimeline.undo())
    expect(result.current.activeTimeline.state.markers).toHaveLength(0)
    expect(isStudioDocumentDirty(result.current.activeDocument)).toBe(false)
  })

  it('keeps the project intact for invalid batches, expired calls and requests for another tab', async () => {
    const { result, call, getProject } = mountStudio()
    const { documentId, revision, tracks: [track] } = await getProject()
    const add: McpStudioTool = {
      name: 'add_notes',
      arguments: { documentId, revision, trackId: track.id, notes: [{ tick: 5 }] },
    }
    expect(await call({
      ...add,
      arguments: { ...add.arguments, notes: [{ tick: 5 }, { tick: 10, volume: 2 }] },
    })).toMatchObject({ status: 'failure', error: expect.stringContaining('volume') })
    expect(await call(add, Date.now() - 1)).toMatchObject({ status: 'failure', error: expect.stringContaining('expired') })

    act(() => {
      result.current.newDocument()
    })
    expect(await call(add)).toMatchObject({ status: 'failure', error: expect.stringContaining('active song') })
    expect(result.current.activeTimeline.state.markers).toHaveLength(0)
    expect(result.current.state.documents[documentId].history.current.markers).toHaveLength(0)
  })

  it('rejects note edits on locked tracks and during a Studio edit transaction', async () => {
    const { result, call, getProject } = mountStudio()
    const { documentId, revision, tracks: [track] } = await getProject()
    const add: McpStudioTool = {
      name: 'add_notes',
      arguments: { documentId, revision, trackId: track.id, notes: [{ tick: 5 }] },
    }
    act(() => result.current.activeTimeline.beginTransaction())
    expect(await call(add)).toMatchObject({ status: 'failure', error: expect.stringContaining('current Studio operation') })
    act(() => {
      result.current.activeTimeline.commitTransaction()
      result.current.activeTimeline.updateTrack(track.id, { locked: true })
    })
    const updated = await getProject()
    expect(await call({
      ...add,
      arguments: { ...add.arguments, revision: updated.revision },
    })).toMatchObject({ status: 'failure', error: expect.stringContaining('unlocked track') })
    expect(result.current.activeTimeline.state.markers).toHaveLength(0)
  })

  it('edits pitch, volume, gate and length for a batch and scales existing automation', async () => {
    const { result, getProject, success } = mountStudio()
    const { documentId, revision, tracks: [track] } = await getProject()
    const added = await success<{ revision: string, markerIds: string[] }>({
      name: 'add_notes',
      arguments: {
        documentId,
        revision,
        trackId: track.id,
        notes: [
          { tick: 3, duration: 10, volumeCurve: [{ tick: 10, value: 0.2, interpolation: 'linear' }] },
          { tick: 24 },
        ],
      },
    })
    const edited = await success<{ revision: string }>({
      name: 'update_markers',
      arguments: {
        documentId,
        revision: added.revision,
        updates: [
          { id: added.markerIds[0], patch: { pitch: 1.5, volume: 0.6, gateTicks: 7, duration: 20, retriggerInterval: 8 } },
          { id: added.markerIds[1], patch: { pan: -0.4, tick: 32, pitch: 0.75 } },
        ],
      },
    })
    expect(await success({
      name: 'list_markers',
      arguments: { documentId, revision: edited.revision, includeCurves: true },
    })).toMatchObject({ markers: [
      { pitch: 1.5, volume: 0.6, gateTicks: 7, duration: 20, retriggerInterval: 8, volumeCurve: [{ tick: 20, value: 0.2 }] },
      { tick: 32, pan: -0.4, pitch: 0.75 },
    ] })
    expect(parse(serialize(result.current.activeTimeline.state)).ok).toBe(true)
    const undone = await success<{ revision: string }>({ name: 'history', arguments: { documentId, revision: edited.revision, action: 'undo' } })
    expect(result.current.activeTimeline.state.markers).toMatchObject([{ duration: 10, pitch: 1 }, { tick: 24, pitch: 1 }])
    await success({ name: 'history', arguments: { documentId, revision: undone.revision, action: 'redo' } })
    expect(result.current.activeTimeline.state.markers).toMatchObject([{ duration: 20, gateTicks: 7 }, { tick: 32, pitch: 0.75 }])
  })

  it('applies settings and mixer changes atomically and keeps the beat meter when editing BPM', async () => {
    const { result, call, getProject, success } = mountStudio()
    const { documentId, revision } = await getProject()
    expect(await call({
      name: 'update_project',
      arguments: { documentId, revision, lengthTicks: 400, settings: { bpm: 0 } },
    })).toMatchObject({ status: 'failure', error: expect.stringContaining('BPM') })
    expect(result.current.activeTimeline.state.lengthTicks).toBe(200)
    expect(result.current.activeTimeline.canUndo).toBe(false)
    const changed = await success<{ revision: string }>({
      name: 'update_project',
      arguments: {
        documentId,
        revision,
        lengthTicks: 400,
        settings: { bpm: 140, metronomeEnabled: true, loop: { enabled: true, startTick: 280, endTick: 360 } },
        master: { limiterEnabled: false, gainDb: -7 },
        credits: { title: 'New arrangement' },
      },
    })
    expect(result.current.activeTimeline.state).toMatchObject({
      lengthTicks: 400,
      settings: { bpm: 140, metronomeEnabled: true, loop: { enabled: true, startTick: 280, endTick: 360 } },
      master: { limiterEnabled: false, gainDb: -7 },
      metadata: { title: 'New arrangement' },
    })

    const event = await success<{ revision: string }>({
      name: 'edit_tempo_map',
      arguments: { documentId, revision: changed.revision, upsert: [{ tick: 90, bpm: 116, meter: { numerator: 3, denominator: 4 } }] },
    })
    const updated = await success<{ revision: string }>({
      name: 'edit_tempo_map',
      arguments: { documentId, revision: event.revision, upsert: [{ tick: 90, bpm: 108 }] },
    })
    expect(await success({ name: 'list_tempo_events', arguments: { documentId, revision: updated.revision } })).toMatchObject({
      events: [{ tick: 0, bpm: 140 }, { tick: 90, bpm: 108, meter: { numerator: 3, denominator: 4 } }],
    })
  })
})
