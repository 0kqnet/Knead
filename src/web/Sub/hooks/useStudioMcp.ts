import { useEffect, useLayoutEffect, useRef } from 'react'
import { flushSync } from 'react-dom'
import { v4 as uuidv4 } from 'uuid'
import { runMcpStudioTool, type McpStudioReply, type McpStudioSnapshot } from '../extensions/builtins/mcp'
import type { GuardedTimelineEdit } from './useTimeline'

type StudioMcpSession = Omit<McpStudioSnapshot, 'revision'> & {
  editorReady: boolean
  dispatchEdit: (action: GuardedTimelineEdit) => void
}

export function useStudioMcp(session: StudioMcpSession) {
  const api = window.myAPI?.mcp
  const current = useRef<(StudioMcpSession & { revision: string }) | null>(null)
  useLayoutEffect(() => {
    if (!api) return
    const previous = current.current
    const revision = previous?.documentId === session.documentId && previous.history.current === session.history.current
      ? previous.revision
      : uuidv4()
    current.current = { ...session, revision }
  })

  useEffect(() => {
    if (!api) return
    let alive = true
    const subscription = api.onCall((id) => {
      void (async () => {
        if (!alive) return
        const call = await api.takeCall(id)
        if (!call || !alive) return
        const snapshot = current.current
        let reply: McpStudioReply
        try {
          if (!snapshot?.editorReady) throw new Error('Wait until the active Studio song is ready.')
          if (Date.now() >= call.expiresAt) throw new Error('The Studio call expired. Refresh the song and retry.')
          const value = runMcpStudioTool(call.tool, snapshot, (edit, expectedResult) => {
            if (Date.now() >= call.expiresAt) throw new Error('The Studio call expired. Refresh the song and retry.')
            flushSync(() => {
              snapshot.dispatchEdit({ type: 'guardedEdit', expectedState: snapshot.history.current, edit })
            })
            const updated = current.current
            if (!updated || updated.documentId !== snapshot.documentId || updated.history.current !== expectedResult) {
              throw new Error('The active song changed during the edit. Call knead_get_project again.')
            }
            return updated.revision
          })
          reply = { status: 'success', value }
        }
        catch (error) {
          reply = { status: 'failure', error: error instanceof Error ? error.message : String(error) }
        }
        await api.finishCall(id, reply)
      })().catch(error => console.error('Could not handle the Studio MCP call', error))
    })
    void subscription.catch(error => console.error('Could not subscribe to Studio MCP calls', error))
    return () => {
      alive = false
      void subscription.then(unlisten => unlisten(), () => undefined)
    }
  }, [api])
}
