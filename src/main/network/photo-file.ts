import type { ReadCredentials } from './firestore-rpc'
import { storageBucket } from '../media/media-document'
import { morseFetch } from './client-agent'

// #856: whether a profile picture's file is still there — asked by its place in the storage, not by an address, which may carry another token for the same
// file. false only where the server says it is not there; anything else that is not a yes (no line, a refusal) is null, and nothing is let go for it.
export async function photoFileThere(auth: ReadCredentials, path: string, signal: AbortSignal = auth.signal, ms = 8000): Promise<boolean | null> {
  try {
    const bounded = AbortSignal.any([signal, auth.signal, AbortSignal.timeout(ms)]), { idToken, appCheckToken } = await auth.authorize(bounded, false)
    bounded.throwIfAborted()
    const response = await morseFetch(`https://firebasestorage.googleapis.com/v0/b/${storageBucket}/o/${encodeURIComponent(path)}`, { method: 'GET', signal: bounded, redirect: 'error', credentials: 'omit', cache: 'no-store',
      headers: { Authorization: `Firebase ${idToken}`, 'X-Firebase-AppCheck': appCheckToken } })
    await response.body?.cancel()
    return response.status === 200 ? true : response.status === 404 ? false : null
  } catch { return null }
}
