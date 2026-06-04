import { useQuery } from '@tanstack/react-query'

interface HealthResponse {
  ok: boolean
  db: string
}

async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch('/health')
  if (!res.ok) {
    throw new Error(`Health check failed: ${res.status}`)
  }
  return res.json() as Promise<HealthResponse>
}

export default function App() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['health'],
    queryFn: fetchHealth,
    retry: 1,
    refetchInterval: 30_000,
  })

  return (
    <div style={{ fontFamily: 'system-ui, sans-serif', padding: '2rem', maxWidth: '480px', margin: '0 auto' }}>
      <h1 style={{ fontSize: '1.5rem', marginBottom: '1rem' }}>FamilySync</h1>
      <div
        style={{
          padding: '1rem',
          borderRadius: '8px',
          background: isLoading ? '#f5f5f5' : isError ? '#fee2e2' : '#dcfce7',
          color: isLoading ? '#666' : isError ? '#991b1b' : '#166534',
        }}
      >
        {isLoading && 'Checking stack...'}
        {isError && 'stack: down'}
        {data && `stack: ${data.ok && data.db === 'up' ? 'up' : 'down'}`}
      </div>
    </div>
  )
}
