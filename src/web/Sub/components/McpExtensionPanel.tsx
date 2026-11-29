import React, { useEffect, useState } from 'react'
import { Box, Button, Flex, Text, Textarea } from '@yamada-ui/react'
import { useTranslation } from 'react-i18next'
import { MCP_EXTENSION_ID, mcpClientConfiguration, type McpConnection } from '../extensions/builtins/mcp'

export const McpExtensionPanel: React.FC = () => {
  const { t } = useTranslation()
  const api = window.myAPI?.mcp
  const [connection, setConnection] = useState<McpConnection | null>(null)
  const [busy, setBusy] = useState(Boolean(api))
  const [error, setError] = useState<string | null>(null)
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle')

  useEffect(() => {
    if (!api) return
    let alive = true
    void api.connection().then((result) => {
      if (alive) setConnection(result)
    }).catch((cause: unknown) => {
      if (alive) setError(String(cause))
    }).finally(() => {
      if (alive) setBusy(false)
    })
    return () => {
      alive = false
    }
  }, [api])

  const setEnabled = async (enabled: boolean) => {
    if (!api || busy) return
    setBusy(true)
    setError(null)
    setCopyState('idle')
    try {
      setConnection(await api.setEnabled(enabled))
    }
    catch (cause) {
      setError(String(cause))
    }
    finally {
      setBusy(false)
    }
  }

  const config = connection?.url && connection.token ? mcpClientConfiguration(connection.url, connection.token) : null
  const copyConfig = async () => {
    if (!config) return
    try {
      await navigator.clipboard.writeText(config)
      setCopyState('copied')
    }
    catch {
      setCopyState('manual')
    }
  }

  const issue = error ?? connection?.error
  const statusKey = connection?.url
    ? 'studio.mcp_listening'
    : connection?.enabled || issue
      ? 'studio.mcp_unavailable'
      : connection ? 'studio.mcp_disabled' : 'studio.mcp_loading'

  return (
    <Box mt="4" p="4" bg="var(--studio-frame)" borderRadius="lg" border="1px solid" borderColor="var(--studio-line)">
      <Flex align="center" gap="3" wrap="wrap">
        <Box flex="1" minW="220px">
          <Text fontWeight="bold">{t('studio.mcp_title')}</Text>
          <Text fontSize="xs" color="var(--studio-muted)">
            {t(api ? 'studio.mcp_description' : 'studio.mcp_desktop_only')}
          </Text>
        </Box>
        {api && (
          <>
            <Text
              fontSize="xs" color={connection?.url ? 'var(--studio-success)' : 'var(--studio-muted)'}
              data-extension-status={MCP_EXTENSION_ID}
            >
              {t(statusKey)}
            </Text>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setEnabled(!connection?.enabled)}>
              {t(connection?.enabled ? 'studio.mcp_disable' : 'studio.mcp_enable')}
            </Button>
          </>
        )}
      </Flex>
      {issue && (
        <Flex mt="3" gap="3" align="center" wrap="wrap">
          <Text fontSize="xs" color="var(--studio-error)" role="alert" flex="1">{issue}</Text>
          {connection?.enabled && !connection.url && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setEnabled(true)}>{t('studio.retry')}</Button>
          )}
        </Flex>
      )}
      {config && (
        <>
          <Flex mt="3" gap="3" align="center" wrap="wrap">
            <Text fontSize="xs" color="var(--studio-muted)" fontFamily="mono" userSelect="text">{connection?.url}</Text>
            <Button size="sm" variant="outline" disabled={busy} onClick={copyConfig}>{t('studio.mcp_copy_config')}</Button>
            {copyState === 'copied' && <Text fontSize="xs" role="status">{t('studio.mcp_copied')}</Text>}
          </Flex>
          {copyState === 'manual' && (
            <Textarea mt="3" readOnly rows={9} value={config} aria-label={t('studio.mcp_copy_config')} />
          )}
        </>
      )}
    </Box>
  )
}
