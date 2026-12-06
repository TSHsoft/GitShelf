import { useStore } from '@/store/useStore'
import { getEagerInboxPromise, clearEagerInboxPromise } from '@/lib/github/eagerInboxFetch'

let statusResetTimer: ReturnType<typeof setTimeout> | null = null

function scheduleStatusReset() {
    if (statusResetTimer) clearTimeout(statusResetTimer)
    statusResetTimer = setTimeout(() => {
        useStore.getState().setInboxSyncStatus('idle')
    }, 3000)
}

/**
 * Checks Gist (gitshelf_pending.json) for pending mobile inbox items.
 * - If items exist, updates store pending_repos so PendingInbox is shown.
 * - If empty or not found, clears local pending_repos so PendingInbox is hidden.
 */
export async function checkRemoteInbox(): Promise<void> {
    const state = useStore.getState()
    if (!state.githubToken || state.patStatus === 'invalid' || !state.isOnline) return
    if (state.inboxSyncStatus === 'checking') return

    state.setInboxSyncStatus('checking')
    const currentGistId = state.gistId || localStorage.getItem('_gs_gist_id')

    try {
        // 1. Try the eager prefetch result first (started before React mounted)
        const eagerPromise = getEagerInboxPromise()
        if (eagerPromise) {
            clearEagerInboxPromise()
            const eagerRepos = await eagerPromise
            if (Array.isArray(eagerRepos)) {
                useStore.getState().setPendingRepos(eagerRepos)
                useStore.getState().setInboxSyncStatus(eagerRepos.length > 0 ? 'found' : 'empty')
                scheduleStatusReset()
                return
            }
        }

        const token = await useStore.getState().getDecryptedToken()
        if (!token) {
            useStore.getState().setInboxSyncStatus('idle')
            return
        }

        let userProfile = useStore.getState().userProfile
        if (!userProfile) {
            try {
                const { fetchAuthenticatedUserProfile } = await import('@/lib/github')
                userProfile = await fetchAuthenticatedUserProfile(token)
                if (userProfile) useStore.getState().setUserProfile(userProfile)
            } catch (err) {
                console.warn('[Inbox] Failed to get user profile for raw URL fallback:', err)
            }
        }

        // 2. Lightweight raw URL fetch with cache-buster
        if (currentGistId && userProfile?.login) {
            const { fetchPendingInboxRaw } = await import('@/lib/github/gists')
            const remoteRepos = await fetchPendingInboxRaw(token, userProfile.login, currentGistId)
            if (Array.isArray(remoteRepos)) {
                useStore.getState().setPendingRepos(remoteRepos)
                useStore.getState().setInboxSyncStatus(remoteRepos.length > 0 ? 'found' : 'empty')
                scheduleStatusReset()
                return
            }
        }

        // 3. Ultimate fallback: full GitHub Gist API fetch
        const { getGistFile } = await import('@/lib/github/gists')
        const result = await getGistFile(token, 'gitshelf_pending.json', currentGistId)
        if (result) {
            if (result.id) {
                useStore.getState().setGistId(result.id)
                localStorage.setItem('_gs_gist_id', result.id)
            }
            const remoteRepos = JSON.parse(result.content)
            if (Array.isArray(remoteRepos)) {
                useStore.getState().setPendingRepos(remoteRepos)
                useStore.getState().setInboxSyncStatus(remoteRepos.length > 0 ? 'found' : 'empty')
            } else {
                useStore.getState().setPendingRepos([])
                useStore.getState().setInboxSyncStatus('empty')
            }
        } else {
            useStore.getState().setPendingRepos([])
            useStore.getState().setInboxSyncStatus('empty')
        }
        scheduleStatusReset()
    } catch (e) {
        console.error('Failed to sync remote inbox:', e)
        useStore.getState().setInboxSyncStatus('error')
        scheduleStatusReset()
    }
}
