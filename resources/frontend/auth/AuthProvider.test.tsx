import {
    act,
    render,
    renderHook,
    screen,
    waitFor,
} from '@testing-library/react';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest';

import {
    EduCoreApiError,
} from '../api/errors';
import {
    emitSessionFailure,
} from '../api/sessionEvents';

import {
    AuthProvider,
    useAuth,
} from './AuthProvider';

const apiRequestMock = vi.fn();

vi.mock('../api/client', () => ({
    apiRequest: (...args: unknown[]) =>
        apiRequestMock(...args),
}));

function AuthProbe() {
    const {
        status,
        user,
        error,
        sessionIssue,
    } = useAuth();

    return (
        <>
            <div data-testid="status">
                {status}
            </div>

            <div data-testid="user">
                {user?.email ?? 'none'}
            </div>

            <div data-testid="error">
                {error?.message ?? 'none'}
            </div>

            <div data-testid="session-kind">
                {sessionIssue?.kind ?? 'none'}
            </div>

            <div data-testid="session-request-id">
                {sessionIssue?.requestId ?? 'none'}
            </div>
        </>
    );
}

function activeUserPayload() {
    return {
        user: {
            id: 'user-1',
            name: 'Learner',
            email: 'learner@example.com',
            role: 'student',
            status: 'active',
            learner_profile_id: 'learner-1',
        },
    };
}

describe('AuthProvider', () => {
    beforeEach(() => {
        apiRequestMock.mockReset();
    });

    it('treats 401 from auth me as unauthenticated', async () => {
        apiRequestMock.mockRejectedValueOnce(
            new EduCoreApiError({
                code: 'unauthenticated',
                message: 'Unauthenticated.',
                status: 401,
                requestId: 'request-401',
            }),
        );

        render(
            <AuthProvider>
                <AuthProbe />
            </AuthProvider>,
        );

        await waitFor(() => {
            expect(
                screen.getByTestId('status'),
            ).toHaveTextContent(
                'unauthenticated',
            );
        });

        expect(
            screen.getByTestId('user'),
        ).toHaveTextContent('none');

        expect(
            screen.getByTestId('error'),
        ).toHaveTextContent('none');

        expect(
            screen.getByTestId(
                'session-kind',
            ),
        ).toHaveTextContent('none');
    });

    it('preserves non-auth failures as an error state', async () => {
        apiRequestMock.mockRejectedValueOnce(
            new EduCoreApiError({
                code: 'internal_error',
                message: 'Service unavailable.',
                status: 500,
                requestId: 'request-500',
            }),
        );

        render(
            <AuthProvider>
                <AuthProbe />
            </AuthProvider>,
        );

        await waitFor(() => {
            expect(
                screen.getByTestId('status'),
            ).toHaveTextContent('error');
        });

        expect(
            screen.getByTestId('error'),
        ).toHaveTextContent(
            'Service unavailable.',
        );
    });

    it('clears an authenticated session after runtime 401', async () => {
        apiRequestMock.mockResolvedValueOnce(
            activeUserPayload(),
        );

        render(
            <AuthProvider>
                <AuthProbe />
            </AuthProvider>,
        );

        await waitFor(() => {
            expect(
                screen.getByTestId('status'),
            ).toHaveTextContent(
                'authenticated',
            );
        });

        act(() => {
            emitSessionFailure({
                kind: 'expired',
                requestId: 'runtime-401',
            });
        });

        expect(
            screen.getByTestId('status'),
        ).toHaveTextContent(
            'unauthenticated',
        );

        expect(
            screen.getByTestId('user'),
        ).toHaveTextContent('none');

        expect(
            screen.getByTestId(
                'session-kind',
            ),
        ).toHaveTextContent('expired');

        expect(
            screen.getByTestId(
                'session-request-id',
            ),
        ).toHaveTextContent(
            'runtime-401',
        );
    });

    it('clears an authenticated session after runtime 419', async () => {
        apiRequestMock.mockResolvedValueOnce(
            activeUserPayload(),
        );

        render(
            <AuthProvider>
                <AuthProbe />
            </AuthProvider>,
        );

        await waitFor(() => {
            expect(
                screen.getByTestId('status'),
            ).toHaveTextContent(
                'authenticated',
            );
        });

        act(() => {
            emitSessionFailure({
                kind: 'csrf',
                requestId: 'runtime-419',
            });
        });

        expect(
            screen.getByTestId('status'),
        ).toHaveTextContent(
            'unauthenticated',
        );

        expect(
            screen.getByTestId(
                'session-kind',
            ),
        ).toHaveTextContent('csrf');

        expect(
            screen.getByTestId(
                'session-request-id',
            ),
        ).toHaveTextContent(
            'runtime-419',
        );
    });
});

describe('explicit session-protection recovery', () => {
    const credentials = {
        email: 'teacher@example.test',
        password: 'synthetic-password',
    };
    const unauthorized = new EduCoreApiError({
        code: 'unauthenticated',
        message: 'Unauthenticated.',
        status: 401,
        requestId: 'expired-401',
    });
    const expiredCsrf = new EduCoreApiError({
        code: 'csrf_token_mismatch',
        message: 'Expired token.',
        status: 419,
        requestId: 'expired-419',
    });
    const renew = vi.fn();

    beforeEach(() => {
        apiRequestMock.mockReset();
        renew.mockReset();
        renew.mockResolvedValue({ ok: true });
        vi.stubGlobal('fetch', renew);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    async function openUnauthenticated() {
        apiRequestMock.mockRejectedValueOnce(unauthorized);
        const hook = renderHook(() => useAuth(), {
            wrapper: AuthProvider,
        });
        await waitFor(() => expect(hook.result.current.status).toBe('unauthenticated'));
        return hook;
    }

    it('does not renew protection for an ordinary login', async () => {
        const { result } = await openUnauthenticated();
        apiRequestMock.mockResolvedValueOnce(activeUserPayload());
        await act(async () => { await result.current.login(credentials); });
        expect(renew).not.toHaveBeenCalled();
        expect(apiRequestMock).toHaveBeenCalledTimes(2);
    });

    it('renews only on the next deliberate login following a 419', async () => {
        const { result } = await openUnauthenticated();
        apiRequestMock.mockRejectedValueOnce(expiredCsrf);
        await act(async () => {
            await expect(result.current.login(credentials)).rejects.toBe(expiredCsrf);
        });
        expect(renew).not.toHaveBeenCalled();
        expect(apiRequestMock).toHaveBeenCalledTimes(2);

        apiRequestMock.mockResolvedValueOnce(activeUserPayload());
        await act(async () => { await result.current.login(credentials); });
        expect(renew).toHaveBeenCalledExactlyOnceWith('/login', {
            method: 'GET',
            credentials: 'same-origin',
            cache: 'no-store',
            redirect: 'error',
            headers: { Accept: 'text/html' },
        });
        expect(apiRequestMock).toHaveBeenCalledTimes(3);
        expect(renew.mock.invocationCallOrder[0]).toBeLessThan(apiRequestMock.mock.invocationCallOrder[2]);
        expect(result.current.status).toBe('authenticated');
    });

    it.each(['expired', 'csrf'] as const)(
        'renews before an explicit login after a runtime %s failure',
        async (kind) => {
            apiRequestMock.mockResolvedValueOnce(activeUserPayload());
            const { result } = renderHook(() => useAuth(), { wrapper: AuthProvider });
            await waitFor(() => expect(result.current.status).toBe('authenticated'));
            act(() => emitSessionFailure({ kind, requestId: 'runtime-failure' }));
            expect(result.current.status).toBe('unauthenticated');
            expect(renew).not.toHaveBeenCalled();
            apiRequestMock.mockResolvedValueOnce(activeUserPayload());
            await act(async () => { await result.current.login(credentials); });
            expect(renew).toHaveBeenCalledTimes(1);
            expect(result.current.status).toBe('authenticated');
            expect(result.current.sessionIssue).toBeNull();
        },
    );

    it('renews before the next explicit login after an expired logout', async () => {
        apiRequestMock.mockResolvedValueOnce(activeUserPayload());
        const { result } = renderHook(() => useAuth(), { wrapper: AuthProvider });
        await waitFor(() => expect(result.current.status).toBe('authenticated'));
        apiRequestMock.mockRejectedValueOnce(expiredCsrf);
        await act(async () => { await result.current.logout(); });
        expect(result.current.status).toBe('unauthenticated');
        expect(renew).not.toHaveBeenCalled();
        apiRequestMock.mockResolvedValueOnce(activeUserPayload());
        await act(async () => { await result.current.login(credentials); });
        expect(renew).toHaveBeenCalledTimes(1);
        expect(result.current.status).toBe('authenticated');
    });

    it('withholds credentials if renewal fails and permits a later explicit recovery', async () => {
        const { result } = await openUnauthenticated();
        apiRequestMock.mockRejectedValueOnce(expiredCsrf);
        await act(async () => {
            await expect(result.current.login(credentials)).rejects.toBe(expiredCsrf);
        });
        renew.mockResolvedValueOnce({ ok: false });
        await act(async () => {
            await expect(result.current.login(credentials)).rejects.toMatchObject({
                status: 419,
                requestId: 'expired-419',
            });
        });
        expect(apiRequestMock).toHaveBeenCalledTimes(2);
        apiRequestMock.mockResolvedValueOnce(activeUserPayload());
        await act(async () => { await result.current.login(credentials); });
        expect(renew).toHaveBeenCalledTimes(2);
        expect(apiRequestMock).toHaveBeenCalledTimes(3);
    });
});
