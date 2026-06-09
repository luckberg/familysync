/**
 * Typed API client for the FamilySync lists API.
 *
 * credentials: 'include' is required so the OIDC session cookie is sent with
 * every request (same pattern as client.ts).
 *
 * Exports: fetchLists, createList, patchList, deleteList
 * Types: List, ListItem, ListsResponse
 */

const BASE = '/api'

async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(`${BASE}${path}`, {
    credentials: 'include',
    ...init,
  })
  if (!res.ok) throw new Error(`${init?.method ?? 'GET'} ${path} failed: ${res.status}`)
  return res
}

// ── Types ──────────────────────────────────────────────────────────────────

export interface List {
  id: number
  name: string
  isShared: boolean
  ownerId: number
  activeCount: number
  doneCount: number
  createdAt?: string
  updatedAt?: string
}

export interface ListItem {
  id: number
  listId: number
  text: string
  checked: boolean
  rank: string
}

export interface ListsResponse {
  lists: List[]
}

// ── Functions ──────────────────────────────────────────────────────────────

export async function fetchLists(): Promise<ListsResponse> {
  return apiFetch('/lists').then((r) => r.json() as Promise<ListsResponse>)
}

export async function createList(payload: {
  name: string
  isShared: boolean
}): Promise<List> {
  return apiFetch('/lists', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }).then((r) => r.json() as Promise<List>)
}

export async function patchList(
  id: number,
  patch: { name?: string; isShared?: boolean },
): Promise<List> {
  return apiFetch(`/lists/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  }).then((r) => r.json() as Promise<List>)
}

export async function deleteList(id: number): Promise<{ id: number }> {
  return apiFetch(`/lists/${id}`, {
    method: 'DELETE',
  }).then((r) => r.json() as Promise<{ id: number }>)
}
